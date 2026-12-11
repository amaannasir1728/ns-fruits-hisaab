// =====================================================================
//  hindi.js — names in Hindi (Devanagari) even when typed in English.
//    1. Fruit dictionary (English + Hinglish spellings)  → exact, offline
//    2. Google Input Tools (free, no key)                 → best spelling for names
//    3. Built-in Hinglish → Devanagari transliteration     → offline fallback
// =====================================================================

const DICT = {
  'apple': 'सेब', 'seb': 'सेब', 'sev': 'सेब', 'saeb': 'सेब',
  'banana': 'केला', 'kela': 'केला', 'kele': 'केला', 'keli': 'केला',
  'pomegranate': 'अनार', 'anar': 'अनार', 'anaar': 'अनार', 'dalimb': 'अनार',
  'orange': 'संतरा', 'santra': 'संतरा', 'santara': 'संतरा', 'santre': 'संतरा', 'narangi': 'नारंगी', 'nagpuri santra': 'नागपुरी संतरा',
  'sweet lime': 'मोसंबी', 'sweetlime': 'मोसंबी', 'mosambi': 'मोसंबी', 'mosambi juice': 'मोसंबी', 'musambi': 'मोसंबी', 'mausambi': 'मोसंबी', 'mosumbi': 'मोसंबी',
  'mango': 'आम', 'aam': 'आम', 'keri': 'कैरी', 'alphonso': 'हापुस आम', 'hapus': 'हापुस आम', 'kesar': 'केसर आम', 'kesar mango': 'केसर आम', 'langda': 'लंगड़ा आम', 'dasheri': 'दशहरी आम', 'totapuri': 'तोतापुरी आम', 'badami': 'बादामी आम', 'payri': 'पायरी आम',
  'grapes': 'अंगूर', 'grape': 'अंगूर', 'angoor': 'अंगूर', 'angur': 'अंगूर', 'black grapes': 'काले अंगूर', 'green grapes': 'हरे अंगूर',
  'papaya': 'पपीता', 'papita': 'पपीता', 'papai': 'पपीता',
  'watermelon': 'तरबूज', 'tarbuj': 'तरबूज', 'tarbooz': 'तरबूज', 'tarbuz': 'तरबूज', 'kalingad': 'कलिंगड',
  'muskmelon': 'खरबूजा', 'melon': 'खरबूजा', 'kharbuja': 'खरबूजा', 'kharbooja': 'खरबूजा', 'kharbuz': 'खरबूजा',
  'guava': 'अमरूद', 'amrud': 'अमरूद', 'amrood': 'अमरूद', 'peru': 'पेरू',
  'pineapple': 'अनानास', 'ananas': 'अनानास', 'annanas': 'अनानास',
  'chikoo': 'चीकू', 'chiku': 'चीकू', 'cheeku': 'चीकू', 'sapota': 'चीकू', 'sapodilla': 'चीकू',
  'kiwi': 'कीवी', 'pear': 'नाशपाती', 'nashpati': 'नाशपाती', 'naspati': 'नाशपाती',
  'litchi': 'लीची', 'lychee': 'लीची', 'lichi': 'लीची', 'leechi': 'लीची',
  'strawberry': 'स्ट्रॉबेरी', 'blueberry': 'ब्लूबेरी', 'cherry': 'चेरी', 'cherries': 'चेरी',
  'custard apple': 'सीताफल', 'sitaphal': 'सीताफल', 'sitafal': 'सीताफल', 'sharifa': 'शरीफा',
  'dragon fruit': 'ड्रैगन फ्रूट', 'dragonfruit': 'ड्रैगन फ्रूट',
  'coconut': 'नारियल', 'nariyal': 'नारियल', 'naral': 'नारियल', 'tender coconut': 'नारियल पानी', 'shahale': 'शहाळे',
  'plum': 'आलूबुखारा', 'aloo bukhara': 'आलूबुखारा', 'alubukhara': 'आलूबुखारा',
  'peach': 'आड़ू', 'aadu': 'आड़ू', 'aru': 'आड़ू',
  'jamun': 'जामुन', 'jambhul': 'जामुन', 'fig': 'अंजीर', 'anjeer': 'अंजीर', 'anjir': 'अंजीर',
  'dates': 'खजूर', 'date': 'खजूर', 'khajur': 'खजूर', 'khajoor': 'खजूर',
  'lemon': 'नींबू', 'nimbu': 'नींबू', 'limbu': 'नींबू', 'lime': 'नींबू',
  'jackfruit': 'कटहल', 'kathal': 'कटहल', 'phanas': 'फणस',
  'amla': 'आंवला', 'avla': 'आंवला', 'gooseberry': 'आंवला',
  'avocado': 'एवोकाडो', 'mangosteen': 'मैंगोस्टीन', 'star fruit': 'कमरख', 'kamrakh': 'कमरख',
  'passion fruit': 'पैशन फ्रूट', 'apricot': 'खुबानी', 'khubani': 'खुबानी', 'mulberry': 'शहतूत', 'shahtoot': 'शहतूत',
  'tamarind': 'इमली', 'imli': 'इमली', 'ber': 'बेर', 'bor': 'बोर', 'jujube': 'बेर', 'bael': 'बेल',
  'sugarcane': 'गन्ना', 'ganna': 'गन्ना', 'cranberry': 'क्रैनबेरी', 'raspberry': 'रास्पबेरी',
  'green apple': 'हरा सेब', 'kashmiri apple': 'कश्मीरी सेब', 'shimla apple': 'शिमला सेब', 'washington apple': 'वॉशिंगटन सेब',
  'fuji apple': 'फ़ूजी सेब', 'gala apple': 'गाला सेब', 'red globe': 'रेड ग्लोब अंगूर', 'robusta': 'रोबस्टा केला', 'elaichi': 'इलायची केला',
};
// Words that can describe a fruit: "green apple", "kashmiri seb".
const WORDS = {
  green: 'हरा', red: 'लाल', black: 'काला', yellow: 'पीला', white: 'सफ़ेद', big: 'बड़ा', small: 'छोटा', imported: 'इम्पोर्टेड',
  kashmiri: 'कश्मीरी', shimla: 'शिमला', nagpuri: 'नागपुरी', nashik: 'नासिक', ratnagiri: 'रत्नागिरी', devgad: 'देवगढ़', local: 'लोकल',
  desi: 'देसी', box: 'बॉक्स', juice: 'जूस', raw: 'कच्चा', kacha: 'कच्चा', pakka: 'पक्का',
};

export const hasLatin = (s) => /[A-Za-z]/.test(String(s || ''));
const norm = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');

/** Dictionary translation of a fruit name, word by word when needed. Returns null when unknown. */
export function dictHindi(text) {
  const t = norm(text);
  if (!t) return null;
  if (DICT[t]) return DICT[t];
  const words = t.split(' ');
  if (words.length > 1) {
    const out = words.map((w) => DICT[w] || WORDS[w] || null);
    if (out.every(Boolean)) return out.join(' ');
  }
  return null;
}

// ---------- offline Hinglish → Devanagari ----------
const VOWELS = [['aa', 'आ', 'ा'], ['ai', 'ऐ', 'ै'], ['au', 'औ', 'ौ'], ['ee', 'ई', 'ी'], ['oo', 'ऊ', 'ू'], ['ii', 'ई', 'ी'], ['uu', 'ऊ', 'ू'],
  ['a', 'अ', ''], ['i', 'इ', 'ि'], ['u', 'उ', 'ु'], ['e', 'ए', 'े'], ['o', 'ओ', 'ो']];
const CONS = [['chh', 'छ'], ['ksh', 'क्ष'], ['kh', 'ख'], ['gh', 'घ'], ['ch', 'च'], ['jh', 'झ'], ['th', 'थ'], ['dh', 'ध'], ['ph', 'फ'], ['bh', 'भ'],
  ['sh', 'श'], ['k', 'क'], ['g', 'ग'], ['c', 'क'], ['j', 'ज'], ['t', 'त'], ['d', 'द'], ['n', 'न'], ['p', 'प'], ['f', 'फ़'],
  ['b', 'ब'], ['m', 'म'], ['y', 'य'], ['r', 'र'], ['l', 'ल'], ['v', 'व'], ['w', 'व'], ['s', 'स'], ['h', 'ह'], ['z', 'ज़'], ['q', 'क'], ['x', 'क्स']];
// Word-final short vowels are usually long in Hindi spellings (kela → केला, pintu → पिंटू).
const FINAL_LONG = { a: 'ा', i: 'ी', u: 'ू' };
/** Join two consonants as a half-letter only for common clusters (tr, pr, shr, st, sp…). */
const joins = (prev, next) => ['r', 'y', 'v', 'w'].includes(next) || (['s', 'sh'].includes(prev) && ['t', 'th', 'p', 'k', 'm', 'n'].includes(next)) || prev === next;

/** Simple offline transliteration (good for most names; Google gives better spellings when online). */
export function translit(text) {
  return String(text || '').split(/(\s+)/).map((word) => {
    if (!/[A-Za-z]/.test(word)) return word;
    const w = word.toLowerCase();
    let out = '';
    let i = 0;
    let prev = null; // key of the previous consonant still waiting for a vowel
    while (i < w.length) {
      const rest = w.slice(i);
      const v = VOWELS.find(([k]) => rest.startsWith(k));
      if (v) {
        const last = i + v[0].length >= w.length;
        if (prev) out += last && FINAL_LONG[v[0]] && w.length > 2 ? FINAL_LONG[v[0]] : v[2];
        else out += v[1];
        i += v[0].length;
        prev = null;
        continue;
      }
      const c = CONS.find(([k]) => rest.startsWith(k));
      if (c) {
        const after = w.slice(i + c[0].length);
        const nextIsCons = after && !VOWELS.some(([k]) => after.startsWith(k)) && CONS.some(([k]) => after.startsWith(k));
        // "n" / "m" before another consonant becomes anusvara (santra → संतरा, pintu → पिंटू).
        if ((c[0] === 'n' || (c[0] === 'm' && /^[pbm]/.test(after))) && i > 0 && nextIsCons) { out += 'ं'; i += 1; prev = null; continue; }
        if (prev && joins(prev, c[0])) out += '्';
        out += c[1];
        i += c[0].length;
        prev = c[0];
        continue;
      }
      out += w[i]; i += 1; prev = null;
    }
    return out;
  }).join('');
}

/** Hindi for a fruit name right now, without network: dictionary first, then transliteration. */
export function fruitHindi(name) {
  if (!hasLatin(name)) return name;
  return dictHindi(name) || translit(name);
}

/** Hindi for a person's name right now, without network. */
export function personHindi(name) {
  if (!hasLatin(name)) return name;
  return translit(name);
}

const cache = new Map();
/** Hindi suggestions for typed English text: dictionary, then Google Input Tools, then offline. */
export async function suggestHindi(text, { fruit = false } = {}) {
  const t = String(text || '').trim();
  if (!t || !hasLatin(t)) return [];
  const key = (fruit ? 'f:' : 'p:') + norm(t);
  if (cache.has(key)) return cache.get(key);
  const out = [];
  const add = (s) => { if (s && !out.includes(s)) out.push(s); };
  if (fruit) add(dictHindi(t));
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 2500);
    const res = await fetch(`https://inputtools.google.com/request?itc=hi-t-i0-und&num=5&cp=0&cs=1&ie=utf-8&oe=utf-8&text=${encodeURIComponent(t)}`, { signal: ctrl.signal });
    clearTimeout(timer);
    const j = await res.json();
    if (j?.[0] === 'SUCCESS') (j[1]?.[0]?.[1] || []).forEach(add);
  } catch { /* offline or blocked: fall back below */ }
  add(translit(t));
  const list = out.slice(0, 5);
  cache.set(key, list);
  return list;
}
