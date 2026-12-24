export {};

const applicationId = process.env.DISCORD_APPLICATION_ID;
const botToken = process.env.DISCORD_BOT_TOKEN;
const guildId = process.env.DISCORD_GUILD_ID;

if (!applicationId || !botToken) {
  throw new Error("Configure DISCORD_APPLICATION_ID e DISCORD_BOT_TOKEN.");
}

const commands = [
  {
    name: "gerarkey",
    description: "Gera uma nova key do RageCore sem invalidar as anteriores.",
    type: 1,
    dm_permission: false,
    options: [
      {
        name: "nome",
        description: "Nome que aparecerá no site, ex.: Cliente2",
        type: 3,
        required: true,
        min_length: 1,
        max_length: 80,
      },
    ],
  },
  {
    name: "statuskey",
    description: "Mostra se sua key do RageCore está ativa.",
    type: 1,
    dm_permission: false,
  },
  {
    name: "revogarkey",
    description: "Revoga a key de um usuário do servidor.",
    type: 1,
    dm_permission: false,
    default_member_permissions: "32",
    options: [
      {
        name: "usuario",
        description: "Usuário que perderá o acesso.",
        type: 6,
        required: true,
      },
    ],
  },
];

const endpoint = guildId
  ? `https://discord.com/api/v10/applications/${applicationId}/guilds/${guildId}/commands`
  : `https://discord.com/api/v10/applications/${applicationId}/commands`;

const response = await fetch(endpoint, {
  method: "PUT",
  headers: {
    Authorization: `Bot ${botToken}`,
    "Content-Type": "application/json",
  },
  body: JSON.stringify(commands),
});

const result = await response.json();
if (!response.ok) throw new Error(`Discord respondeu ${response.status}: ${JSON.stringify(result)}`);
console.log(`Comandos registrados: ${Array.isArray(result) ? result.map((command) => command.name).join(", ") : "OK"}`);
