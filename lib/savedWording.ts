/**
 * The owner's saved wording for defects. Edit here to change what the defect
 * screen offers; the AI ("Write it up") also copies this style.
 *
 * Source: the owner's "Common roofing deficiencies" PDF (Dec 29 2026), all 29
 * entries, plus the shingle, deck and drain wording the app already had.
 *
 * `recommended` is the repair not done yet (Field bid / Inspection).
 * `corrected` is the same repair in past tense (Service: the work is done).
 * `words` are extra things an agent might type that aren't in the title.
 * It ships inside the app, so it needs no signal.
 */
export interface SavedWording {
  group: string;
  title: string;
  found: string;
  recommended: string;
  corrected: string;
  materials: string;
  words: string;
}

type Row = [title: string, found: string, recommended: string, corrected: string, materials: string, words: string];

const GROUPS: Array<[group: string, rows: Row[]]> = [
  ["Shingle roof and decking", [
    ["Lifted shingles", "Existing shingles are lifted and no longer sealed flat, increasing the potential for wind damage and water intrusion.", "Re-secure lifted shingles and seal them down with compatible roof sealant. Replace creased or torn shingles as needed.", "Re-secured lifted shingles and sealed them down with compatible roof sealant.", "Shingles, Fasteners, Roof Sealant", "loose raised unsealed blown lifting tab"],
    ["Pipe boot defect", "Existing pipe boot flashing is cracked or missing, increasing the potential for water intrusion.", "Install new pipe boot flashing and seal collar.", "Installed new pipe boot flashing and sealed collar.", "Pipe Boot Flashing, Fasteners, Sealant", "vent jack collar"],
    ["Exposed ridge cap fasteners", "Existing ridge cap fasteners are exposed or backing out, increasing the potential for water intrusion.", "Reseat fasteners and seal heads with elastomeric sealant.", "Reseated fasteners and sealed heads with elastomeric sealant.", "Fasteners, Elastomeric Sealant", "nail nails pop"],
    ["Soft decking", "Existing roof decking is soft or damaged in localized areas.", "Cut out compromised section, install new sheathing, and tie in underlayment.", "Cut out compromised section, installed new sheathing, and tied in underlayment.", "Sheathing, Underlayment, Fasteners", "rot rotted rotten plywood osb wood spongy deck"],
  ]],
  ["Metal roof", [
    ["Fastener failure", "Existing roof fasteners are failing, increasing the potential for water intrusion.", "Replace failed fasteners as needed. Clean and prepare the affected areas and encapsulate existing and new fastener heads with compatible roof sealant.", "Replaced failed fasteners as needed. Cleaned and prepared the affected areas and encapsulated existing and new fastener heads with compatible roof sealant.", "Fasteners, Roof Sealant", "screw screws metal backing"],
    ["Punctures, rips and tears", "Existing metal roof panels have punctures, rips and tears, allowing potential water intrusion.", "Clean and prepare the affected areas. Install compatible metal patches and seal as needed.", "Cleaned and prepared the affected areas. Installed compatible metal patches and sealed as needed.", "Sheet Metal, Fasteners, Sealant", "hole holes metal panel"],
    ["Sealant failure", "Existing sealant is deteriorated or failing, increasing the potential for water intrusion.", "Remove old or loose sealant as needed. Clean and prepare the affected areas. Apply compatible sealant to restore a watertight condition.", "Removed old or loose sealant as needed. Cleaned and prepared the affected areas. Applied compatible sealant to restore a watertight condition.", "Sealant, Cleaners", "caulk caulking cracked"],
    ["Open metal panel laps", "Existing panel laps are open or have failed sealant, allowing potential water intrusion.", "Remove loose sealant as needed. Clean and prepare the affected areas. Secure loose laps and reseal with compatible sealant.", "Removed loose sealant as needed. Cleaned and prepared the affected areas. Secured loose laps and resealed with compatible sealant.", "Fasteners, Sealant", "seam"],
    ["Missing and damaged insulation", "Existing insulation is damaged and missing in several areas, compromising thermal protection.", "Remove damaged insulation as needed. Clean and prepare the affected areas. Install new insulation and secure all applicable seams.", "Removed damaged insulation as needed. Cleaned and prepared the affected areas. Installed new insulation and secured all applicable seams.", "Insulation, Primer, Seam Tape, Insulation Tape, Brushes, Chip Brushes", ""],
    ["Vent penetration sealant failure", "Existing sealant around vent penetrations is deteriorating, increasing the potential for water intrusion.", "Remove old or loose coating as needed. Clean and prepare the affected areas. Apply Karnak Flex around vent penetrations to restore a watertight condition.", "Removed old or loose coating as needed. Cleaned and prepared the affected areas. Applied Karnak Flex around vent penetrations to restore a watertight condition.", "Karnak Flex, Brushes", "pipe caulk"],
  ]],
  ["Single-ply (TPO / PVC)", [
    ["Aging membrane", "The existing roof membrane shows signs of aging and deterioration, increasing the potential for water intrusion.", "Clean and prepare the affected areas. Install compatible membrane target patches over deteriorated areas as needed.", "Cleaned and prepared the affected areas. Installed compatible membrane target patches over deteriorated areas as needed.", "Roofing Membrane, Membrane Cleaner", "tpo pvc old worn"],
    ["Loose roof membrane", "The existing roof membrane is loose and no longer lies flush with the roofing system.", "Thoroughly clean and prepare the affected areas. Install new compatible membrane strips and seal all applicable seams and edges.", "Thoroughly cleaned and prepared the affected areas. Installed new compatible membrane strips and sealed all applicable seams and edges.", "Roofing Membrane, Membrane Cleaner", "tpo pvc wrinkle billowing"],
    ["Open membrane seams", "Existing membrane seams are open, increasing the potential for water intrusion.", "Clean and prepare the affected seams. Heat-weld where possible and install compatible membrane patches as needed. Probe completed welds.", "Cleaned and prepared the affected seams. Heat-welded where possible and installed compatible membrane patches as needed. Probed completed welds.", "Roofing Membrane, Membrane Cleaner", "tpo pvc separation separated split lap"],
    ["Failed penetration flashing", "Existing membrane flashing around roof penetrations is deteriorated or open.", "Clean and prepare the affected areas. Install compatible membrane flashing as needed and heat-weld all applicable seams. Probe completed welds.", "Cleaned and prepared the affected areas. Installed compatible membrane flashing as needed and heat-welded all applicable seams. Probed completed welds.", "Roofing Membrane, Membrane Cleaner", "tpo pvc pipe"],
    ["Failed termination sealant", "Existing sealant at membrane terminations is deteriorating.", "Remove failed sealant as needed. Clean and prepare the affected areas. Secure loose termination bars and apply compatible sealant along the top edge.", "Removed failed sealant as needed. Cleaned and prepared the affected areas. Secured loose termination bars and applied compatible sealant along the top edge.", "Termination Bars, Fasteners, Sealant", "term bar caulk"],
    ["Punctured membrane", "The existing roof membrane has punctures or holes that may allow water intrusion.", "Clean and prepare the affected areas. Install compatible membrane target patches, heat-weld applicable edges and probe completed welds.", "Cleaned and prepared the affected areas. Installed compatible membrane target patches, heat-welded applicable edges and probed completed welds.", "Roofing Membrane, Membrane Cleaner", "tpo pvc hole tear puncture cut"],
  ]],
  ["Built-up roof (BUR)", [
    ["Aging BUR roof", "The existing BUR roofing system shows signs of aging and deterioration.", "Remove loose gravel, dirt, and debris. Clean and prepare the affected areas. Apply Karnak 229 to suitable repair areas in accordance with manufacturer instructions.", "Removed loose gravel, dirt, and debris. Cleaned and prepared the affected areas. Applied Karnak 229 to suitable repair areas in accordance with manufacturer instructions.", "Karnak 229, Brushes, Rollers", "gravel tar built old"],
    ["Deteriorated BUR around AC units", "The existing BUR roof surface and flashing around AC units show signs of deterioration.", "Remove loose gravel and debris. Clean and prepare the affected areas. Perform three-course repairs at flashing corners using roof cement and reinforcing fabric as needed. Apply Karnak 229 to suitable repair areas.", "Removed loose gravel and debris. Cleaned and prepared the affected areas. Performed three-course repairs at flashing corners using roof cement and reinforcing fabric as needed. Applied Karnak 229 to suitable repair areas.", "Karnak 229, Roof Cement, Reinforcing Fabric, Trowels, Brushes", "hvac curb rtu gravel tar"],
    ["Failed wall flashing", "Existing wall flashing is deteriorated, increasing the potential for water intrusion.", "Clean and prepare the affected areas. Perform three-course repairs using compatible roof cement and reinforcing fabric as needed. Coat the affected wall base and adjacent roof surface as appropriate.", "Cleaned and prepared the affected areas. Performed three-course repairs using compatible roof cement and reinforcing fabric as needed. Coated the affected wall base and adjacent roof surface as appropriate.", "Roof Cement, Reinforcing Fabric, Compatible Coating, Trowels, Brushes", "parapet"],
    ["Open flashing corners", "Existing flashing corners have openings that may allow water intrusion.", "Clean and prepare the affected areas. Perform three-course repairs using roof cement and reinforcing fabric to restore waterproofing.", "Cleaned and prepared the affected areas. Performed three-course repairs using roof cement and reinforcing fabric to restore waterproofing.", "Roof Cement, Reinforcing Fabric, Trowels", ""],
    ["Failed pitch pan sealer", "Existing pitch pan sealer is deteriorated, leaving penetrations vulnerable to water intrusion.", "Remove deteriorated sealer as needed. Clean and prepare the pitch pan, prime as required, and refill with compatible pourable sealer.", "Removed deteriorated sealer as needed. Cleaned and prepared the pitch pan, primed as required, and refilled with compatible pourable sealer.", "Pourable Sealer, Primer", "pocket"],
  ]],
  ["Gutters and drainage", [
    ["Gutter debris", "Debris has accumulated inside the gutters, restricting proper drainage.", "Remove accumulated debris from gutters and clear downspout openings as needed. Collect and properly dispose of debris.", "Removed accumulated debris from gutters and cleared downspout openings as needed. Collected and properly disposed of debris.", "Trash Bags, Gloves", "clogged full leaves dirty clean"],
    ["Damaged gutters", "Existing gutters are damaged, affecting proper drainage.", "Remove and replace damaged gutter sections with matching materials. Install new gutter hangers as needed to ensure proper support and drainage.", "Removed and replaced damaged gutter sections with matching materials. Installed new gutter hangers as needed to ensure proper support and drainage.", "Gutters, Gutter Hangers, Fasteners", "bent sagging loose hanger"],
    ["Failed gutter joint sealant", "Existing gutter joint sealant is deteriorated, allowing water to escape.", "Remove failed sealant as needed. Clean and prepare the affected joints and apply compatible gutter sealant.", "Removed failed sealant as needed. Cleaned and prepared the affected joints and applied compatible gutter sealant.", "Gutter Sealant", "leaking leak drip seam"],
    ["Damaged downspouts and missing kickouts", "Existing downspouts are damaged or missing kickouts, affecting drainage away from the building.", "Remove and replace damaged downspouts. Install missing kickouts and secure components with straps and fasteners as needed.", "Removed and replaced damaged downspouts. Installed missing kickouts and secured components with straps and fasteners as needed.", "Downspouts, Kickouts, Straps, Fasteners", ""],
    ["Bent downspout kickouts", "Existing downspout kickouts are bent, affecting proper drainage.", "Straighten and reshape damaged kickouts as much as possible to restore functionality.", "Straightened and reshaped damaged kickouts as much as possible to restore functionality.", "Fasteners as Needed", ""],
    ["Roof debris", "Debris has accumulated on the roof, restricting proper drainage.", "Remove accumulated debris and clear drainage areas as needed. Collect and properly dispose of all debris.", "Removed accumulated debris and cleared drainage areas as needed. Collected and properly disposed of all debris.", "Trash Bags, Gloves", "leaves branches trash"],
    ["Clogged roof drain", "Debris is blocking the roof drain strainer, restricting proper drainage.", "Clear debris from drain basket, flush downspout, and verify free flow.", "Cleared debris from drain basket, flushed downspout, and verified free flow.", "Trash Bags, Gloves", "blocked scupper"],
    ["Standing water", "Water is ponding on the roof due to localized low spots or poor drainage.", "Install tapered insulation crickets to redirect water flow toward active drains.", "Installed tapered insulation crickets to redirect water flow toward active drains.", "Tapered Insulation, Roofing Membrane, Membrane Cleaner", "puddle pond"],
  ]],
  ["Edge metal, walls and equipment", [
    ["Damaged and loose edge metal", "Existing edge metal has damaged and loose sections, increasing the potential for water intrusion.", "Remove and replace damaged edge metal with matching materials. Reattach and secure loose sections with appropriate fasteners.", "Removed and replaced damaged edge metal with matching materials. Reattached and secured loose sections with appropriate fasteners.", "Edge Metal, Fasteners", "drip fascia"],
    ["Failed coping joints", "Existing coping joints have failed sealant and loose attachments.", "Remove failed sealant as needed. Clean and prepare the affected areas. Retighten loose screws, secure joints with pop rivets as needed, and apply compatible sealant.", "Removed failed sealant as needed. Cleaned and prepared the affected areas. Retightened loose screws, secured joints with pop rivets as needed, and applied compatible sealant.", "Fasteners, Pop Rivets, Sealant", "parapet cap"],
    ["Damaged coping cap", "Existing coping cap is bent or displaced, compromising proper attachment.", "Straighten and reposition damaged coping as much as possible. Reattach and seal affected areas as needed.", "Straightened and repositioned damaged coping as much as possible. Reattached and sealed affected areas as needed.", "Fasteners, Pop Rivets, Sealant", "parapet loose bent"],
    ["Failed wall control joint sealant", "Existing wall joint sealant is deteriorated, increasing the potential for water intrusion.", "Remove failed sealant as needed. Clean and prepare joints. Install backer rod as needed and apply compatible sealant.", "Removed failed sealant as needed. Cleaned and prepared joints. Installed backer rod as needed and applied compatible sealant.", "Backer Rod, Sealant", "caulk expansion"],
    ["Deteriorated ductwork seams", "Existing ductwork seams and coating show signs of deterioration.", "Remove loose coating as needed. Clean and prepare affected areas. Perform three-course repairs using compatible coating and reinforcing mesh.", "Removed loose coating as needed. Cleaned and prepared affected areas. Performed three-course repairs using compatible coating and reinforcing mesh.", "Compatible Coating, Reinforcing Mesh, Brushes", "duct hvac"],
    ["Open wall penetrations", "Openings in the exterior wall may allow water intrusion.", "Clean and prepare affected areas. Install compatible sheet metal patches where needed and seal applicable edges and openings.", "Cleaned and prepared affected areas. Installed compatible sheet metal patches where needed and sealed applicable edges and openings.", "Sheet Metal, Fasteners, Sealant", "hole gap"],
  ]],
];

export const SAVED_WORDING: SavedWording[] = GROUPS.flatMap(([group, rows]) =>
  rows.map(([title, found, recommended, corrected, materials, words]) => ({ group, title, found, recommended, corrected, materials, words })),
);

/** What fills "Recommended repair": the repair, then its materials line, as in the owner's proposals. */
export function recommendedText(w: SavedWording): string {
  return `${w.recommended}\nMaterials Include: ${w.materials}.`;
}

const split = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2);

/** Words that sit in most roof notes, so they say nothing about which defect it is. */
const COMMON = new Set(["the", "and", "roof", "roofing", "defect", "with", "from", "due", "for", "existing"]);
const SEARCH = SAVED_WORDING.map((w) => split(`${w.title} ${w.words}`).filter((x) => !COMMON.has(x)));

/** "boot" finds "boots" and the other way round. */
const same = (typed: string, word: string) => word.startsWith(typed) || (word.length > 3 && typed.startsWith(word));

/** Groups that only fit one kind of roof. Gutters, walls and edge metal fit any. */
const ROOF_GROUPS = new Set(["Shingle roof and decking", "Metal roof", "Single-ply (TPO / PVC)", "Built-up roof (BUR)"]);

/**
 * Best matches first; a tie keeps the list's order. With a known roof
 * (`roofGroup`), wording for this roof goes first and wording for other kinds
 * last, so "hole" on a TPO job offers the membrane patch, not the metal one.
 */
export function matchSavedWording(typed: string, limit = 3, roofGroup?: string | null): SavedWording[] {
  const words = split(typed).filter((w) => !COMMON.has(w));
  return SAVED_WORDING.map((w, i) => ({ w, score: words.filter((t) => SEARCH[i].some((s) => same(t, s))).length }))
    .filter((x) => x.score > 0)
    .map((x) => ({ ...x, score: x.score + (!roofGroup || !ROOF_GROUPS.has(x.w.group) ? 0 : x.w.group === roofGroup ? 1.5 : -1.5) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.w);
}
