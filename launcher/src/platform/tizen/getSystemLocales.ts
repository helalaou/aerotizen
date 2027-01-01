// Some TVs report the menu language only in language and leave languages set to US English.
export const getSystemLocales = (navigator?: Pick<Navigator, "language" | "languages">): string[] => {
  const locales = new Set<string>();
  for (const value of [navigator?.language, ...(navigator?.languages ?? [])]) {
    if (!value) {
      continue;
    }
    const locale = value.replace(/_/g, "-");
    locales.add(locale);
    // Chromium may lack Nynorsk date formats. Retain the region and try Bokmål before unrelated locales.
    if (/^(nn|no)(-|$)/i.test(locale)) {
      locales.add(locale.replace(/^[^-]+/, "nb"));
    }
  }
  return [...locales];
};
