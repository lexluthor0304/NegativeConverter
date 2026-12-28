// How the three languages string text together. Chinese and Japanese put no space between sentences.
const COMMA = { zh: '，', ja: '、' };

/** Several facts in one line. */
export function listed(parts, language) {
  return parts.filter(Boolean).join(COMMA[language] || ', ');
}

/** Names in one line: all of them, or the first few and how many more. */
export function someOf(names, language, most = 5) {
  const comma = COMMA[language] ? '、' : ', ';
  if (names.length <= most + 1) return names.join(comma);
  const first = names.slice(0, most).join(comma), more = names.length - most;
  return {
    fr: `${first} et ${more} autres`, de: `${first} und ${more} weitere`, es: `${first} y ${more} más`,
    hi: `${first} और ${more} अन्य`, id: `${first} dan ${more} lainnya`,
    vi: `${first} và ${more} ảnh khác`, th: `${first} และอีก ${more} ภาพ`,
    zh: `${first}，还有 ${more} 张`, ja: `${first}、ほか ${more} 枚` }[language] || `${first} and ${more} more`;
}

/** Several sentences after each other. */
export function sentences(parts, language) {
  return parts.filter(Boolean).join(COMMA[language] ? '' : ' ');
}
