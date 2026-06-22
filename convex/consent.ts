export const CONSENT_NOTICES: Record<string, string> = {
  en: "By chatting, you agree I can remember this conversation for [retentionDays] to help you.",
  es: "Al chatear, aceptas que puedo recordar esta conversación durante [retentionDays] para ayudarte.",
  fr: "En discutant, vous acceptez que je puisse mémoriser cette conversation pendant [retentionDays] pour vous aider.",
  de: "Durch das Chatten stimmen Sie zu, dass ich dieses Gespräch [retentionDays] lang speichern darf, um Ihnen zu helfen.",
  pt: "Ao conversar, você concorda que posso lembrar desta conversa por [retentionDays] para ajudá-lo.",
  ja: "チャットすることで、お手伝いのためにこの会話を[retentionDays]間記憶することに同意いただけます。",
};

function formatDays(days: number, language: string): string {
  const dayFormats: Record<string, string> = {
    en: `${days} days`,
    es: `${days} días`,
    fr: `${days} jours`,
    de: `${days} Tage`,
    pt: `${days} dias`,
    ja: `${days}日間`,
  };
  return dayFormats[language] || `${days} days`;
}

export function getConsentNotice(language: string, retentionDays: number): string {
  const template = CONSENT_NOTICES[language] || CONSENT_NOTICES.en;
  const localized = formatDays(retentionDays, language);
  return template.replace('[retentionDays]', localized);
}
