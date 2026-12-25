/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Spell checking: which dictionaries the engine gets, which languages are checked, and
// when Polish text must be left alone because there is no Polish dictionary to read it.
//
// The engine only finds dictionaries through Firefox's own front end, so we hand it two
// folders: the program's "dictionaries" (ships en-US) and the profile's "dictionaries"
// (yours; an update or reinstall does not touch it).

export const PREF_LEVEL = "layout.spellcheckDefault"; // the engine's own switch: 0 is off
export const PREF_LANGUAGES = "coldfox.spell.languages"; // "" means every installed one
export const PREF_POLISH_USER = "coldfox.spell.polishUser";

// ---------- which language is this? (used in page processes) ----------

const POLISH_LETTERS = /[ąćęłńśźż]/;
const POLISH_SOUNDS = /prz|szcz|dzie/;
// Common words, also as typed without Polish letters. Words English uses too ("to", "do",
// "a", "on", "my", "we", "no", "ten") stay out of both lists.
const POLISH_WORDS = new Set(("nie się sie jest są czy jak że ze na za po od dla co tak ale lub oraz już juz tylko bardzo mam masz " +
  "jestem jesteś czy cześć czesc witam dzień dzien dobry dobra proszę prosze dzięki dzieki dziękuję dziekuje chcę chce chciałbym " +
  "chcialbym chciałabym chcialabym mogę moge można mozna teraz więc wiec bo też tez jeszcze pozdrawiam wszystko mnie ciebie tego " +
  "jaki który ktory siema hej nic kiedy gdzie dlaczego może moze będzie bedzie był byl była byla jakiś jakis").split(" "));
const ENGLISH_WORDS = new Set(("the and is are you your of that this these with for have has had it not what can could will would " +
  "should from they them there their please thanks thank hello hi how why when where which was were been being an in at if " +
  "or am our us he she his her its about just like some any all there's it's i'm don't").split(" "));

// "pl", "en" or "" when the words do not tell. Only the end of a long text counts.
export function textLanguage(text) {
  let words = String(text || "").slice(-1500).toLowerCase().replaceAll("’", "'").match(/\p{L}+(?:'\p{L}+)?/gu) || [];
  let polish = 0, english = 0;
  for (let w of words) {
    if (ENGLISH_WORDS.has(w)) {
      english++;
    } else if (POLISH_WORDS.has(w) || POLISH_LETTERS.test(w) || POLISH_SOUNDS.test(w)) {
      polish++;
    }
  }
  if (polish && polish >= english) {
    return "pl";
  }
  return english > polish ? "en" : "";
}

// Asked only when no Polish dictionary is in use. For someone whose Windows is Polish, a
// field is checked once it reads as English; for anyone else, unless it reads as Polish.
export function shouldCheck({ text, pageLang, polishUser }) {
  let lang = textLanguage(text);
  if (lang) {
    return lang === "en";
  }
  return !polishUser && !/^pl\b/i.test(pageLang || "");
}

// The installed dictionaries to check against, given the stored choice.
export function activeDictionaries(installed, setting) {
  let chosen = String(setting || "").split(",").filter(code => installed.includes(code));
  return chosen.length ? chosen : [...installed];
}

export const hasPolish = codes => codes.some(c => /^pl\b/i.test(c));

// What to store after a language is ticked or unticked. The last one stays ticked.
export function toggledLanguages(installed, setting, code) {
  let chosen = activeDictionaries(installed, setting);
  let next = chosen.includes(code) ? chosen.filter(c => c !== code) : [...chosen, code];
  if (!next.length) {
    next = chosen;
  }
  return installed.every(c => next.includes(c)) ? "" : next.join(",");
}

// ---------- the browser's side (parent process only) ----------

const folders = [];
let started = false;

const engine = () => Cc["@mozilla.org/spellchecker/engine;1"].getService(Ci.mozISpellCheckingEngine);

function folderIn(key) {
  let dir = Services.dirsvc.get(key, Ci.nsIFile);
  dir.append("dictionaries");
  return dir;
}

export const SpellCheck = {
  get userFolder() {
    return folderIn("ProfD");
  },

  // (Re)reads both folders. Yours comes last, so it wins over one that shipped.
  load() {
    for (let dir of folders.splice(0)) {
      engine().removeDirectory(dir);
    }
    for (let dir of [folderIn("GreD"), this.userFolder]) {
      if (dir.exists()) {
        engine().addDirectory(dir);
        folders.push(dir);
      }
    }
  },

  start() {
    if (started) {
      return;
    }
    started = true;
    this.load();
    let locales = [];
    try {
      let os = Cc["@mozilla.org/intl/ospreferences;1"].getService(Ci.mozIOSPreferences);
      locales = [...os.systemLocales, ...os.regionalPrefsLocales, ...Services.prefs.getStringPref("intl.accept_languages", "").split(",")];
    } catch (e) {
      console.error(e);
    }
    Services.prefs.setBoolPref(PREF_POLISH_USER, locales.some(l => /^\s*pl\b/i.test(l)));
    this.forgetSites();
  },

  // The engine notes a language per site, which would be a list of places you typed in.
  // The choice here is one for all sites, so those notes are dropped.
  forgetSites() {
    try {
      Cc["@mozilla.org/content-pref/service;1"].getService(Ci.nsIContentPrefService2).removeByName("spellcheck.lang", null);
    } catch (e) {
      console.error(e);
    }
  },

  installed() {
    return engine().getDictionaryList().sort();
  },

  // The languages text is checked against right now.
  active() {
    return activeDictionaries(this.installed(), Services.prefs.getStringPref(PREF_LANGUAGES, ""));
  },

  name(code, locale = "en-US") {
    try {
      return new Intl.DisplayNames(locale, { type: "language" }).of(code);
    } catch (e) {
      return code; // a dictionary with a name that is not a language code
    }
  },

  addWord(word) {
    Cc["@mozilla.org/spellchecker/personaldictionary;1"].getService(Ci.mozIPersonalDictionary).addWord(word);
  },
};
