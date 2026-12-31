/** Working out which class sections a piece of work is for, from its title. */

/**
 * Finds "Sec C", "Sections A & B", "@CS D" and "BCS-5F". Section letters have to be
 * capitals, so "read section a" does not count.
 */
const SECTION_NAME =
  /\b(?:(?:[Ss]ections?|[Ss]ec|SECTIONS?|SEC)[\s.:-]*|B?S?(?:CS|SE|DS|AI|CY|EE)[\s-]*\d?)([A-Z]\b(?:\s*(?:,|&|\/|and)\s*[A-Z]\b)*)/g;

/** True only if the title names sections and this one is not among them. */
export function isForOtherSection(title: string, section: string): boolean {
  const named = [...title.matchAll(SECTION_NAME)].flatMap(([, letters = '']) => letters.match(/\b[A-Z]\b/g) ?? []);
  return named.length > 0 && !named.includes(section.toUpperCase());
}
