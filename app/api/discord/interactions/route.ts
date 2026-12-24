import { getActiveAccessKeysByDiscordId, issueAccessKey, revokeAccess } from "@/lib/auth/database";
import { verifyDiscordSignature } from "@/lib/discord/verify";

export const runtime = "nodejs";

type DiscordUser = {
  id: string;
  username: string;
  global_name?: string | null;
};

type DiscordInteraction = {
  type: number;
  guild_id?: string;
  member?: {
    user?: DiscordUser;
    roles?: string[];
    permissions?: string;
  };
  user?: DiscordUser;
  data?: {
    name?: string;
    options?: Array<{ name: string; value?: string }>;
  };
};

const EPHEMERAL = 64;

function reply(content: string, ephemeral = true) {
  return Response.json({
    type: 4,
    data: { content, flags: ephemeral ? EPHEMERAL : undefined },
  });
}

function interactionUser(interaction: DiscordInteraction) {
  return interaction.member?.user || interaction.user;
}

function hasAccessRole(interaction: DiscordInteraction) {
  const requiredRole = process.env.DISCORD_ACCESS_ROLE_ID;
  return !requiredRole || interaction.member?.roles?.includes(requiredRole);
}

function isGuildManager(interaction: DiscordInteraction) {
  const permissions = BigInt(interaction.member?.permissions || "0");
  return (permissions & 8n) === 8n || (permissions & 32n) === 32n;
}

function isAllowedGuild(interaction: DiscordInteraction) {
  const guildId = process.env.DISCORD_GUILD_ID;
  return !guildId || interaction.guild_id === guildId;
}

export async function POST(request: Request) {
  const contentLength = Number(request.headers.get("content-length") || "0");
  if (Number.isFinite(contentLength) && contentLength > 128_000) return new Response("payload too large", { status: 413 });
  const rawBody = await request.text();
  if (!verifyDiscordSignature(
    rawBody,
    request.headers.get("x-signature-ed25519"),
    request.headers.get("x-signature-timestamp"),
  )) {
    return new Response("invalid request signature", { status: 401 });
  }

  let interaction: DiscordInteraction;
  try {
    interaction = JSON.parse(rawBody) as DiscordInteraction;
  } catch {
    return new Response("invalid json", { status: 400 });
  }

  if (interaction.type === 1) return Response.json({ type: 1 });
  if (interaction.type !== 2 || !interaction.data?.name) return reply("Interação não suportada.");
  if (!isAllowedGuild(interaction)) return reply("Este comando só funciona no servidor autorizado.");

  const user = interactionUser(interaction);
  if (!user) return reply("Não consegui identificar seu usuário do Discord.");

  try {
    if (interaction.data.name === "gerarkey") {
      if (!hasAccessRole(interaction)) {
        return reply("Você ainda não possui o cargo necessário para acessar o RageCore.");
      }
      const displayName = user.global_name || user.username;
      const requestedName = interaction.data.options?.find((option) => option.name === "nome")?.value;
      const clientName = String(requestedName || displayName).trim().slice(0, 80) || displayName;
      const { accessKey } = await issueAccessKey(user.id, displayName, clientName);
      return reply([
        `## Key do RageCore · ${clientName}`,
        `\`${accessKey}\``,
        "",
        "Use esta key na tela de acesso do site. Ela continua válida mesmo se você gerar outras keys depois.",
        "Não envie a key para outras pessoas.",
      ].join("\n"));
    }

    if (interaction.data.name === "statuskey") {
      const records = await getActiveAccessKeysByDiscordId(user.id);
      if (records.length === 0) return reply("Você não possui uma key ativa. Use `/gerarkey` para criar uma.");
      return reply(`Você possui ${records.length} key(s) ativa(s). A mais recente termina em \`•••••-${records[0].keyHint}\`.`);
    }

    if (interaction.data.name === "revogarkey") {
      if (!isGuildManager(interaction)) return reply("Somente administradores podem revogar acessos.");
      const targetId = interaction.data.options?.find((option) => option.name === "usuario")?.value;
      if (!targetId) return reply("Informe o usuário que terá o acesso revogado.");
      const revoked = await revokeAccess(targetId);
      return reply(revoked ? `Acesso de <@${targetId}> revogado.` : "Esse usuário não possui uma key ativa.");
    }

    return reply("Comando desconhecido.");
  } catch (error) {
    console.error("RageCore Discord interaction error", error instanceof Error ? error.message : "unknown");
    return reply("O sistema de keys está indisponível no momento. Tente novamente em instantes.");
  }
}
