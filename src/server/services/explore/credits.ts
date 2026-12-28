import type {
  MbArtistCredits,
  MbCreditRelease,
  MbRelation,
  MbReleaseGroup,
  MbTrackRelease,
} from "@/server/services/catalog/musicbrainz";
import { normalizeName } from "@/server/services/catalog/musicbrainz";

// Sourced, never generated: every credit here is a MusicBrainz relationship.

export type CreditPerson = { mbid: string; name: string; roles: string[] };
export type CreditGroup = { label: string; people: CreditPerson[] };
export type CreditPlace = { mbid: string; name: string; roles: string[] };
export type CreditLabel = { mbid: string; name: string };

export type RecordCredits = {
  releaseId: string | null;
  groups: CreditGroup[];
  places: CreditPlace[];
  labels: CreditLabel[];
};

const GROUPS = [
  "Produced by",
  "Written by",
  "Musicians",
  "Arranged by",
  "Engineering",
  "Artwork & notes",
] as const;
type GroupLabel = (typeof GROUPS)[number];

// MusicBrainz relationship type → where it goes and how it reads.
const ROLE: Record<string, { group: GroupLabel; role: string }> = {
  producer: { group: "Produced by", role: "Producer" },
  composer: { group: "Written by", role: "Composer" },
  lyricist: { group: "Written by", role: "Lyrics" },
  writer: { group: "Written by", role: "Writer" },
  librettist: { group: "Written by", role: "Libretto" },
  instrument: { group: "Musicians", role: "Instruments" },
  vocal: { group: "Musicians", role: "Vocals" },
  performer: { group: "Musicians", role: "Performer" },
  "performing orchestra": { group: "Musicians", role: "Orchestra" },
  conductor: { group: "Musicians", role: "Conductor" },
  "chorus master": { group: "Musicians", role: "Chorus master" },
  arranger: { group: "Arranged by", role: "Arranger" },
  orchestrator: { group: "Arranged by", role: "Orchestration" },
  "instrument arranger": { group: "Arranged by", role: "Arranger" },
  "vocal arranger": { group: "Arranged by", role: "Vocal arranger" },
  engineer: { group: "Engineering", role: "Engineer" },
  recording: { group: "Engineering", role: "Recording" },
  mix: { group: "Engineering", role: "Mixing" },
  mastering: { group: "Engineering", role: "Mastering" },
  remixer: { group: "Engineering", role: "Remix" },
  "sound engineer": { group: "Engineering", role: "Sound" },
  "audio engineer": { group: "Engineering", role: "Audio engineer" },
  programming: { group: "Engineering", role: "Programming" },
  "liner notes": { group: "Artwork & notes", role: "Liner notes" },
  design: { group: "Artwork & notes", role: "Design" },
  "design/illustration": { group: "Artwork & notes", role: "Design" },
  "graphic design": { group: "Artwork & notes", role: "Graphic design" },
  illustration: { group: "Artwork & notes", role: "Illustration" },
  photography: { group: "Artwork & notes", role: "Photography" },
  "art direction": { group: "Artwork & notes", role: "Art direction" },
};

// Attributes that change the role ("assistant engineer"), not list it.
const MODIFIERS = new Set([
  "additional",
  "assistant",
  "associate",
  "co",
  "executive",
  "guest",
  "solo",
]);

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const roleNames = (rel: MbRelation, base: string) => {
  const attrs = rel.attributes ?? [];
  const mods = attrs.filter((a) => MODIFIERS.has(a));
  const rest = attrs.filter((a) => !MODIFIERS.has(a) && a !== "task");
  // Instruments and vocals name the instrument itself ("Rhodes piano").
  if (rel.type === "instrument" || rel.type === "vocal") {
    const named = rest.filter((a) => a !== "other instruments");
    if (named.length) return named;
    if (rest.length) return ["Other instruments"];
    return [base];
  }
  if (!mods.length) return [base];
  const prefix = mods.map((m) => (m === "co" ? "Co-" : `${m} `)).join("");
  return [capitalize(`${prefix}${base.toLowerCase()}`)];
};

const PLACE_ROLE: Record<string, string> = {
  "recorded at": "Recorded",
  "mixed at": "Mixed",
  "mastered at": "Mastered",
  "engineered at": "Engineered",
  "produced at": "Produced",
  "edited at": "Edited",
};

export const creditsFromRelease = (release: MbCreditRelease): RecordCredits => {
  const people = new Map<GroupLabel, Map<string, CreditPerson>>();
  const places = new Map<string, CreditPlace>();

  const add = (rel: MbRelation) => {
    if (rel.place && PLACE_ROLE[rel.type]) {
      const p = places.get(rel.place.id) ?? {
        mbid: rel.place.id,
        name: rel.place.name,
        roles: [],
      };
      if (!p.roles.includes(PLACE_ROLE[rel.type]))
        p.roles.push(PLACE_ROLE[rel.type]);
      places.set(rel.place.id, p);
      return;
    }
    const kind = ROLE[rel.type];
    if (!kind || !rel.artist) return;
    const group = people.get(kind.group) ?? new Map<string, CreditPerson>();
    const person = group.get(rel.artist.id) ?? {
      mbid: rel.artist.id,
      name: rel.artist.name,
      roles: [],
    };
    for (const r of roleNames(rel, kind.role)) {
      if (!person.roles.includes(r)) person.roles.push(r);
    }
    group.set(rel.artist.id, person);
    people.set(kind.group, group);
  };

  for (const rel of release.relations ?? []) add(rel);
  for (const medium of release.media ?? []) {
    for (const track of medium.tracks ?? []) {
      for (const rel of track.recording.relations ?? []) {
        add(rel);
        // Writers sit on the work the recording performs.
        if (rel.type === "performance" && rel.work) {
          for (const w of rel.work.relations ?? []) add(w);
        }
      }
    }
  }

  const labels = new Map<string, CreditLabel>();
  for (const li of release["label-info"] ?? []) {
    if (li.label && !/^\[no label\]$/i.test(li.label.name)) {
      labels.set(li.label.id, { mbid: li.label.id, name: li.label.name });
    }
  }

  return {
    releaseId: release.id,
    groups: GROUPS.flatMap((label) => {
      const list = [...(people.get(label)?.values() ?? [])];
      return list.length ? [{ label, people: list }] : [];
    }),
    places: [...places.values()],
    labels: [...labels.values()],
  };
};

const creditCount = (c: RecordCredits) =>
  c.groups.reduce((n, g) => n + g.people.length, 0);

// Prefer the release with the most tracks listed; vinyl first, then oldest.
export const creditCandidates = (releases: MbTrackRelease[], max = 2) =>
  [...releases]
    .filter((r) => r.media?.some((m) => m.tracks?.length))
    .sort((a, b) => {
      const vinyl = (r: MbTrackRelease) =>
        r.media?.some((m) => /vinyl/i.test(m.format ?? "")) ? 1 : 0;
      return (
        vinyl(b) - vinyl(a) ||
        (a.date || "9999").localeCompare(b.date || "9999")
      );
    })
    .slice(0, max)
    .map((r) => r.id);

// ── A person's other records ─────────────────────────────────────────────────

export type PersonRecord = {
  kind: "release-group" | "release";
  mbid: string;
  title: string;
  year: number | null;
  roles: string[];
};

export type Person = {
  mbid: string;
  name: string;
  detail: string | null;
  credited: PersonRecord[];
  own: PersonRecord[];
  /** Their Spotify artist, from MusicBrainz: the exact avatar match. */
  spotifyId?: string | null;
};

const yearOf = (date?: string) => {
  const y = Number.parseInt(date?.slice(0, 4) ?? "", 10);
  return Number.isFinite(y) ? y : null;
};

const byNewest = (a: PersonRecord, b: PersonRecord) =>
  (b.year ?? 0) - (a.year ?? 0) || a.title.localeCompare(b.title);

export const personFromArtist = (
  artist: MbArtistCredits,
  discography: MbReleaseGroup[],
  limit = 60
): Person => {
  const own: PersonRecord[] = discography.map((rg) => ({
    kind: "release-group",
    mbid: rg.id,
    title: rg.title,
    year: yearOf(rg["first-release-date"]),
    roles: [],
  }));
  const ownTitles = new Set(own.map((r) => normalizeName(r.title)));

  // Releases repeat per pressing: one row per title, oldest year, all roles.
  const credited = new Map<string, PersonRecord>();
  for (const rel of artist.relations ?? []) {
    if (rel.direction === "backward") continue;
    const kind = ROLE[rel.type];
    if (!kind) continue;
    const target = rel.release_group ?? rel.release;
    if (!target) continue;
    const key = normalizeName(target.title);
    if (ownTitles.has(key)) continue;
    const year = yearOf(
      rel.release_group?.["first-release-date"] ?? rel.release?.date
    );
    const roles = roleNames(rel, kind.role);
    const prev = credited.get(key);
    if (prev) {
      for (const r of roles) if (!prev.roles.includes(r)) prev.roles.push(r);
      if (year && (!prev.year || year < prev.year)) prev.year = year;
      if (rel.release_group && prev.kind === "release") {
        prev.kind = "release-group";
        prev.mbid = rel.release_group.id;
      }
    } else {
      credited.set(key, {
        kind: rel.release_group ? "release-group" : "release",
        mbid: target.id,
        title: target.title,
        year,
        roles,
      });
    }
  }

  return {
    mbid: artist.id,
    name: artist.name,
    detail: artist.disambiguation || null,
    credited: [...credited.values()].sort(byNewest).slice(0, limit),
    own: own.sort(byNewest).slice(0, limit),
  };
};

export const isEmptyCredits = (c: RecordCredits) =>
  creditCount(c) === 0 && !c.places.length;

export { creditCount };
