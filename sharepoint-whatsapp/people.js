// Who may ask the WhatsApp number for files. The Data Room holds client
// documents, so the number answers only the phone numbers listed here; a
// message from any other number gets no reply at all.
//
// Owners (OWNER_NUMBERS in the service's settings) are always allowed and
// are the only ones who can add or remove people, by messaging the number:
// "add 0300 1234567 Name", "remove 0300 1234567", "list".
//
// Searching the firm's email reaches every mailbox, so it is open to the
// owners and to the people an owner has let in to it by name
// ("email on 0300 1234567"); being on the list alone is not enough.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/**
 * A phone number as WhatsApp writes it: digits only, country code first.
 * "0300 1234567", "+92 300 1234567" and "00923001234567" are one number.
 * Returns "" when the text is not a phone number.
 */
export function phoneDigits(value, countryCode = "92") {
  let digits = String(value ?? "").replace(/@.*$/, "").replace(/\D/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  // A local number as people write it at home: 0, then the ten digits.
  else if (digits.startsWith("0") && digits.length === 11) digits = countryCode + digits.slice(1);
  return digits.length >= 10 && digits.length <= 15 ? digits : "";
}

/**
 * The list, kept in one small file. `owners` come from the settings and are
 * never written to the file.
 */
export function createPeople({ file, owners = [], countryCode = "92" }) {
  const ownerSet = new Set(owners.map((o) => phoneDigits(o, countryCode)).filter(Boolean));
  let people = {};
  if (file && existsSync(file)) {
    try {
      people = JSON.parse(readFileSync(file, "utf8")).people ?? {};
    } catch {
      // A damaged file must not open the door or lose the list: keep it aside.
      renameSync(file, `${file}.unreadable-${Date.now()}`);
    }
  }
  // Numbers that messaged and were not answered, newest last, so an owner
  // can see who is waiting to be added.
  const turnedAway = new Map();

  const save = () => {
    if (!file) return;
    mkdirSync(dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, JSON.stringify({ people }, null, 2));
    renameSync(tmp, file);
  };

  return {
    isOwner: (phone) => ownerSet.has(phone),
    isAllowed: (phone) => !!phone && (ownerSet.has(phone) || Object.hasOwn(people, phone)),
    nameOf: (phone) => people[phone]?.name ?? null,
    canEmail: (phone) => !!phone && (ownerSet.has(phone) || people[phone]?.email === true),
    /** Lets someone on the list search email (on = true) or stops it. Returns their number, or null when they are not on the list. */
    setEmail(number, on, changedBy) {
      const phone = phoneDigits(number, countryCode);
      if (!phone || !Object.hasOwn(people, phone)) return null;
      if (on) people[phone] = { ...people[phone], email: true, emailBy: changedBy, emailAt: new Date().toISOString() };
      else {
        const { email, emailBy, emailAt, ...rest } = people[phone];
        people[phone] = rest;
      }
      save();
      return phone;
    },
    add(number, name, addedBy) {
      const phone = phoneDigits(number, countryCode);
      if (!phone) return null;
      // Adding someone already on the list renames them and keeps what they may do.
      people[phone] = { ...people[phone], name: String(name ?? "").trim().slice(0, 80) || null, addedBy, addedAt: new Date().toISOString() };
      turnedAway.delete(phone);
      save();
      return phone;
    },
    remove(number) {
      const phone = phoneDigits(number, countryCode);
      if (!phone || !Object.hasOwn(people, phone)) return null;
      delete people[phone];
      save();
      return phone;
    },
    list: () => Object.entries(people).map(([phone, p]) => ({ phone, name: p.name, email: p.email === true })),
    owners: () => [...ownerSet],
    noteTurnedAway(phone, name) {
      turnedAway.delete(phone);
      turnedAway.set(phone, { name: name || null, at: new Date().toISOString() });
      while (turnedAway.size > 20) turnedAway.delete(turnedAway.keys().next().value);
    },
    turnedAway: () => [...turnedAway.entries()].map(([phone, v]) => ({ phone, ...v })),
  };
}
