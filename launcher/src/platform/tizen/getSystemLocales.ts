// Some TVs report the menu language only in language and leave languages set to US English.
export const getSystemLocales = (navigator?: Pick<Navigator, "language" | "languages">): string[] => {
  const locales = [navigator?.language || "", ...(navigator?.languages ?? [])];
  return [...new Set(locales.filter(Boolean).map((locale) => locale.replace(/_/g, "-")))];
};
