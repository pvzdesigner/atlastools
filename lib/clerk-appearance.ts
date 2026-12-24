/** Tema do Clerk alinhado à identidade RageCore: cinzas, off-white e cantos retos. */
const socialButton = {
  backgroundColor: "#202329",
  border: "1px solid #3a3e48",
  borderRadius: 0,
  color: "#f2f0ea",
  boxShadow: "none",
  "&:hover": { backgroundColor: "#2b2e36", borderColor: "#8b909c", color: "#f2f0ea" },
  "&:focus-visible": { outline: "2px solid #f2f0ea", outlineOffset: "2px" },
};

export const ragecoreClerkAppearance = {
  variables: {
    colorPrimary: "#f2f0ea",
    colorPrimaryForeground: "#0b0c0e",
    colorBackground: "#121316",
    colorForeground: "#f2f0ea",
    colorMuted: "#181a1f",
    colorMutedForeground: "#b4b8c2",
    colorNeutral: "#f2f0ea",
    colorInput: "#181a1f",
    colorInputForeground: "#f2f0ea",
    colorBorder: "#3a3e48",
    borderRadius: "0px",
  },
  elements: {
    rootBox: "atlas-clerk-root",
    cardBox: "atlas-clerk-box",
    card: "atlas-clerk-card",
    footer: "atlas-clerk-footer",
    socialButtonsBlockButton: socialButton,
    socialButtonsIconButton: socialButton,
    socialButtonsBlockButtonText: { color: "#f2f0ea", fontWeight: 600 },
    formButtonPrimary: { backgroundColor: "#f2f0ea", backgroundImage: "none", color: "#0b0c0e", borderRadius: 0, boxShadow: "none", "&:hover": { backgroundColor: "#ffffff", color: "#0b0c0e" } },
    footerActionLink: { color: "#f2f0ea", textDecoration: "underline" },
  },
};

/** O nome do app vem do painel do Clerk ("Atlas Tools"); estes textos mostram a marca atual. */
export const ragecoreClerkLocalization = {
  signIn: {
    start: { title: "Sign in to RageCore", titleCombined: "Continue to RageCore" },
    emailCode: { subtitle: "to continue to RageCore" },
    emailCodeMfa: { subtitle: "to continue to RageCore" },
    emailLink: { subtitle: "to continue to RageCore" },
    emailLinkMfa: { subtitle: "to continue to RageCore" },
    phoneCode: { subtitle: "to continue to RageCore" },
    alternativePhoneCodeProvider: { subtitle: "to continue to RageCore" },
  },
  signUp: { emailLink: { subtitle: "to continue to RageCore" } },
};
