import { describe, expect, test } from "bun:test"
import { LOCALES, LOCALE_TAGS, matchLocale } from "./locales"
import { localizedListParts, richTemplateParts } from "./language"

describe("rich translations", () => {
  test("lets the translated phrase position a rich slot", () => {
    const names = { type: "names" }
    expect(richTemplateParts("Written by {{names}}", { names })).toEqual(["Written by ", names])
    expect(richTemplateParts("{{names}} tarafından yazıldı", { names })).toEqual([names, " tarafından yazıldı"])
  })

  test("keeps list elements intact while localizing punctuation", () => {
    const items = [{ id: 1 }, { id: 2 }, { id: 3 }]
    // oxlint-disable-next-line anti-slop/no-runtime-typeof -- the check is that no element was stringified
    expect(localizedListParts("en", items).filter((part) => typeof part !== "string")).toEqual(items)
  })
})

describe("dictionaries", () => {
  test("are flat string maps in every locale", async () => {
    const modules = await Promise.all(
      LOCALES.flatMap((locale) => [
        import(`./${locale}`),
        import(`../../../../ui/src/i18n/${locale}`),
      ]),
    )

    const nested = modules.flatMap((module) =>
      // oxlint-disable-next-line anti-slop/no-runtime-typeof -- the check is that no value is nested
      Object.entries<unknown>(module.dict).filter(([, value]) => typeof value !== "string"),
    )

    expect(nested).toEqual([])
  })
})

describe("locale detection", () => {
  test("follows preference order and skips invalid or unsupported tags", () => {
    expect(matchLocale(["not_a_locale", "fr-FR"])).toBe("fr")
    expect(matchLocale(["eo", "de-DE"])).toBe("de")
  })

  test.each([
    [["zh-TW"], "zht"],
    [["zh-SG"], "zh"],
    [["pa-PK"], "pa"],
    [["pa-IN", "fr"], "fr"],
    [["az-Cyrl", "de"], "de"],
    [["sr-Cyrl"], "sr"],
    [["sr-Latn", "en"], "en"],
    [["uz-Latn"], "uz"],
    [["no"], "no"],
    [["nb-NO"], "no"],
    [["nn-NO"], "no"],
    [["he"], "he"],
    [["he-IL"], "he"],
  ])("uses Unicode likely subtags to map %p to %p", (tags, locale) => {
    expect<string | undefined>(matchLocale([...tags])).toBe(locale)
  })
})

describe("ICU data", () => {
  test("accepts every locale in standard Intl formatters", () => {
    for (const locale of LOCALES) {
      const tag = LOCALE_TAGS[locale]
      expect(() => new Intl.Locale(tag), `${locale} locale`).not.toThrow()
      expect(() => new Intl.NumberFormat(tag), `${locale} number`).not.toThrow()
      expect(() => new Intl.DateTimeFormat(tag), `${locale} date`).not.toThrow()
      expect(() => new Intl.PluralRules(tag), `${locale} plural`).not.toThrow()
      expect(() => new Intl.ListFormat(tag), `${locale} list`).not.toThrow()
      expect(() => new Intl.DisplayNames(tag, { type: "language" }), `${locale} names`).not.toThrow()
      expect(() => new Intl.Segmenter(tag), `${locale} segmenter`).not.toThrow()
    }
  })
})
