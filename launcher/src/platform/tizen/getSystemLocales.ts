// Some TVs report the menu language only in language and leave languages set to US English.
export const getSystemLocales = (navigator?: Pick<Navigator, "language" | "languages">): string[] => {
  const locales = new Set<string>();
  for (const value of [navigator?.language, ...(navigator?.languages ?? [])]) {
    if (!value) {
      continue;
    }
    const locale = value.replace(/_/g, "-");
    // Samsung TVs report nn-NO for Bokmål menus. Try Bokmål first so dates match the menus.
    if (/^(nn|no)(-|$)/i.test(locale)) {
      locales.add(locale.replace(/^[^-]+/, "nb"));
    }
    locales.add(locale);
  }
  return [...locales];
};
