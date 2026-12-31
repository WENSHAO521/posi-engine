/** Descriptions of a journal used to look for bias in the benchmark. No rule reads them. Pure functions, no I/O. */

const REGIONS = {
  Africa: 'DZ AO BJ BW BF BI CV CM CF TD KM CG CD CI DJ EG GQ ER SZ ET GA GM GH GN GW KE LS LR LY MG MW ML MR MU MA MZ NA NE NG RW ST SN SC SL SO ZA SS SD TZ TG TN UG ZM ZW RE YT SH EH',
  'North America': 'US CA BM GL PM',
  'Latin America and Caribbean': 'AR BO BR CL CO CR CU DO EC SV GT HN HT JM MX NI PA PY PE PR UY VE TT BB BS BZ GY SR GP MQ GF CW AW DM GD LC VC AG KN KY VG VI AI MS TC BQ SX MF BL FK',
  'East Asia': 'CN HK MO TW JP KR KP MN',
  'South-East Asia': 'ID MY SG TH PH VN MM KH LA BN TL',
  'South Asia': 'IN PK BD LK NP BT MV AF IR',
  'West Asia': 'TR SA AE QA KW BH OM YE IQ SY JO LB IL PS CY GE AM AZ',
  'Central Asia': 'KZ KG TJ TM UZ',
  'Eastern Europe': 'RU UA BY PL CZ SK HU RO BG MD',
  'Northern, Southern and Western Europe': 'GB IE FR DE NL BE LU CH AT LI MC IT ES PT GR MT SM VA AD SE NO DK FI IS EE LV LT HR SI RS BA ME MK AL XK FO GI IM JE GG AX SJ',
  Oceania: 'AU NZ FJ PG NC PF SB VU WS TO GU KI FM MH NR PW TV CK NU TK WF AS MP NF',
}
const REGION = new Map(Object.entries(REGIONS).flatMap(([r, codes]) => codes.split(' ').map(c => [c, r])))
export const regionOf = country => (country ? REGION.get(country) ?? 'other' : 'unknown')

const band = (n, steps) => (n == null ? 'unknown' : steps.find(([min]) => n >= min)[1])
export const itemsBand = n => band(n, [[1000, '1,000 or more'], [200, '200 to 999'], [50, '50 to 199'], [20, '20 to 49'], [10, '10 to 19'], [1, '1 to 9'], [0, 'none']])
export const publisherBand = n => band(n, [[1000, '1,000 or more'], [100, '100 to 999'], [10, '10 to 99'], [2, '2 to 9'], [0, '1']])
/** Years since the first eligible publication in the sources, which can be later than the journal's founding. */
export const ageBand = (first, year) => band(first == null ? null : year - first, [[50, '50 or more'], [20, '20 to 49'], [10, '10 to 19'], [5, '5 to 9'], [-99, 'under 5']])

/** Who registers most of the items' DOIs; "none" when most items have no DOI. */
export function doiKind({ items, crossref, other }) {
  if (!items) return 'unknown'
  if (crossref * 2 >= items) return 'Crossref'
  if (other * 2 >= items) return 'other agency'
  return (crossref + other) * 2 < items ? 'mostly without DOI' : 'mixed'
}
export const accessKind = ({ in_doaj, open_access }) => (in_doaj ? 'in DOAJ' : open_access ? 'open access, not in DOAJ' : open_access === false ? 'not known as open access' : 'unknown')

/**
 * Counts by the values of one description, at each level of the population. `rate` is benchmark over active: a group far
 * below the total rate is under-represented among the journals that others are compared with. Groups with fewer than
 * `minimum` active journals are added up in one entry, so that every breakdown has the same totals.
 */
export function composition(rows, key, { minimum = 0 } = {}) {
  const groups = new Map(), active = new Map(), nameOf = r => key(r) ?? 'unknown'
  for (const r of rows) if (r.active) active.set(nameOf(r), (active.get(nameOf(r)) ?? 0) + 1)
  for (const r of rows) {
    const own = nameOf(r), k = (active.get(own) ?? 0) >= minimum ? own : `groups under ${minimum} active journals`, g = groups.get(k) ?? { registry: 0, active: 0, evaluation_eligible: 0, benchmark: 0, standard: 0 }
    g.registry++
    if (r.active) g.active++
    if (r.evaluation_eligible) g.evaluation_eligible++
    if (r.benchmark) g.benchmark++
    if (r.benchmark === 'standard') g.standard++
    groups.set(k, g)
  }
  return Object.fromEntries([...groups].sort((a, b) => b[1].active - a[1].active || (a[0] < b[0] ? -1 : 1))
    .map(([k, g]) => [k, { ...g, rate: g.active ? Math.round(1000 * g.benchmark / g.active) / 1000 : null }]))
}
