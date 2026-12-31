// Generates the NATION_ROSTERS literal of src/teams/nations.js (16 countries x 8 players).
//   node tools/gen_nations.mjs > out.js     then paste over the NATION_ROSTERS block
// Deterministic (fixed seed). The same rules for every country, as tools/gen_teams.mjs builds the
// clubs: the career model's makePlayer at the country's base, the default five [0..4] exactly the
// career best-five pick, the five's mean slot overall the base, every bench player a little weaker
// than the starters of his position. Then, the same for every country: first names and surnames
// from that country's lists below, each used once; looks drawn at random from all eight LOOKS and
// kept only when the squad has at least two skin tones and three hair colours.
//
// Every player is invented. The surnames are ordinary ones in each country, checked against the
// well-known footballers of that country: none of them is one. The first names are common ones.
// Run once; the output is literal data so squads never move when the career model changes.

import { Rng } from '../src/sim/rng.js';
import { LOOKS } from '../src/career/data.js';
import { makePlayer, overall, slotOverall } from '../src/career/model.js';
import { bestFive } from '../src/career/flow.js';
import { NATIONS } from '../src/teams/nations.js';

const SEED = 80316;
const POS = [0, 1, 1, 2, 2, 0, 1, 2];
const OFF = [1, 1, -1, 0, -1, -4, -3, -3];     // target overall = base + OFF (bench below)

// [first names (12), surnames (8)] by country, in NATIONS order (A-Z, at most 9 letters)
export const NAMES = {
  ESP: [['ALVARO', 'DIEGO', 'PABLO', 'SERGIO', 'JAVIER', 'MARIO', 'HUGO', 'ADRIAN', 'IKER', 'RUBEN', 'MARCOS', 'DANIEL'],
    ['SOTO', 'MONTERO', 'ARROYO', 'BERMEJO', 'OLIVARES', 'QUINTANA', 'ESPINOSA', 'CORDERO']],
  ARG: [['TOMAS', 'MATEO', 'FACUNDO', 'SANTIAGO', 'NICOLAS', 'JOAQUIN', 'IGNACIO', 'FRANCO', 'AGUSTIN', 'GONZALO', 'BRUNO', 'EZEQUIEL'],
    ['QUIROGA', 'FIGUEROA', 'SANDOVAL', 'MALDONADO', 'TOLEDO', 'ARCE', 'BENEGAS', 'OJEDA']],
  FRA: [['LUCAS', 'THEO', 'ENZO', 'MAXIME', 'JULIEN', 'BAPTISTE', 'CLEMENT', 'QUENTIN', 'ADRIEN', 'MATHIS', 'YANIS', 'SAMUEL'],
    ['BOUCHER', 'AUBRY', 'FLEURY', 'MOULIN', 'GUYOT', 'ROLLAND', 'PASQUIER', 'DELAUNAY']],
  ENG: [['JACK', 'GEORGE', 'OLIVER', 'HARRY', 'CHARLIE', 'ALFIE', 'JOSHUA', 'KWAME', 'DANIEL', 'TOBY', 'SAMUEL', 'ARCHIE'],
    ['BRAMHALL', 'CRANFIELD', 'ELLERBY', 'ROWNTREE', 'THWAITES', 'LINDLEY', 'MENSAH', 'BRENNAN']],
  BRA: [['JOAO', 'PEDRO', 'LUCAS', 'GABRIEL', 'RAFAEL', 'MATHEUS', 'GUSTAVO', 'THIAGO', 'FELIPE', 'CAIO', 'DAVI', 'LEANDRO'],
    ['PEIXOTO', 'AZEVEDO', 'REZENDE', 'COELHO', 'LACERDA', 'DAMASCENO', 'PAIVA', 'MEDEIROS']],
  POR: [['RUI', 'DUARTE', 'GONCALO', 'AFONSO', 'TOMAS', 'DINIS', 'RODRIGO', 'MARTIM', 'NUNO', 'VASCO', 'HENRIQUE', 'TIAGO'],
    ['LOURENCO', 'ABREU', 'LEITE', 'BORGES', 'LOBO', 'AMARAL', 'FIGUEIRA', 'FARIA']],
  NED: [['DAAN', 'SEM', 'LUUK', 'BRAM', 'JESSE', 'THIJS', 'MILAN', 'RUBEN', 'NIELS', 'STIJN', 'JORDY', 'KOEN'],
    ['VISSER', 'HOEKSTRA', 'VEENSTRA', 'POSTMA', 'HUISMAN', 'GERRITSEN', 'BOERSMA', 'KUIPER']],
  GER: [['LUKAS', 'JONAS', 'FELIX', 'LEON', 'NIKLAS', 'TIM', 'PAUL', 'FINN', 'JAN', 'MORITZ', 'ELIAS', 'JULIAN'],
    ['SCHREIBER', 'ZIEGLER', 'LORENZ', 'ALBRECHT', 'WINKLER', 'SEIDEL', 'VOIGT', 'ENGEL']],
  CRO: [['IVAN', 'MARKO', 'ANTE', 'JOSIP', 'FILIP', 'DINO', 'TOMISLAV', 'NIKOLA', 'BRUNO', 'KARLO', 'DARIO', 'ROKO'],
    ['HORVAT', 'GOLUBIC', 'KOLAR', 'KLARIC', 'GALIC', 'MIKULIC', 'CINDRIC', 'BUTKOVIC']],
  MOR: [['YOUSSEF', 'HAMZA', 'ANAS', 'AYOUB', 'ILIAS', 'ADAM', 'MEHDI', 'OMAR', 'KARIM', 'NABIL', 'ZAKARIA', 'RAYAN'],
    ['BENNANI', 'TAZI', 'BERRADA', 'CHRAIBI', 'LAHLOU', 'OUAZZANI', 'KETTANI', 'BENKIRANE']],
  ITA: [['LORENZO', 'MATTEO', 'ALESSIO', 'DAVIDE', 'ANDREA', 'MARCO', 'LUCA', 'SIMONE', 'TOMMASO', 'PIETRO', 'EDOARDO', 'GIULIO'],
    ['SANTORO', 'RINALDI', 'BARBIERI', 'VITALE', 'PIRAS', 'PALUMBO', 'BENEDETTI', 'MONTANARI']],
  MEX: [['EMILIANO', 'SANTIAGO', 'ALEJANDRO', 'RODRIGO', 'URIEL', 'JESUS', 'LUIS', 'MIGUEL', 'RICARDO', 'ERICK', 'MAXIMO', 'LEONARDO'],
    ['CERVANTES', 'BECERRA', 'VILLEGAS', 'ZUNIGA', 'TAPIA', 'GALLEGOS', 'CISNEROS', 'TRUJILLO']],
  USA: [['JAKE', 'MASON', 'CALEB', 'ETHAN', 'LOGAN', 'BRANDON', 'JORDAN', 'MARCUS', 'DYLAN', 'AIDEN', 'CARLOS', 'KEVIN'],
    ['WHITAKER', 'CALLAHAN', 'ESPARZA', 'KOWALSKI', 'SULLIVAN', 'JEFFERSON', 'BARNETT', 'CHEN']],
  JPN: [['HARUTO', 'SOTA', 'YUTO', 'RIKU', 'KAITO', 'REN', 'HIRO', 'DAIKI', 'KENTA', 'SHO', 'YUMA', 'TAIGA'],
    ['KINOSHITA', 'NOGUCHI', 'IWASAKI', 'SAKURAI', 'OTSUKA', 'HIRANO', 'FUJIMORI', 'ARAI']],
  KOR: [['JIHO', 'MINJUN', 'SEOJUN', 'DOYUN', 'HAJUN', 'JUWON', 'YEJUN', 'SIWOO', 'JUNSEO', 'HYUNWOO', 'TAEYANG', 'DONGHYUN'],
    ['PYO', 'MAENG', 'TAK', 'CHAE', 'HAM', 'GIL', 'WON', 'MIN']],
  NGA: [['CHIDI', 'EMEKA', 'TUNDE', 'SEGUN', 'IBRAHIM', 'TOBI', 'KELECHI', 'FEMI', 'DAMILOLA', 'OBINNA', 'YUSUF', 'AHMED'],
    ['ADEYEMI', 'OGUNLEYE', 'ADEBAYO', 'OKORO', 'CHUKWU', 'OKEKE', 'ABUBAKAR', 'DANLADI']],
};

const rng = new Rng(SEED);
const ri = (a, b) => a + Math.floor(rng.next() * (b - a + 1));
function shuffled(list) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng.next() * (i + 1));
    const t = a[i]; a[i] = a[j]; a[j] = t;
  }
  return a;
}

function ageFor(i) {
  if (i === 0) return ri(24, 33);           // first-choice keeper
  if (i === 5) return ri(19, 34);           // backup keeper: a kid or a veteran
  if (i < 5) return ri(21, 31);
  return ri(18, 26);
}

// Looks: all eight equally likely, kept when the squad mixes skin tones (2+) and hair (3+).
function looks() {
  for (;;) {
    const l = [];
    for (let i = 0; i < 8; i++) l.push(Math.floor(rng.next() * LOOKS.length));
    if (new Set(l.map(k => LOOKS[k].skin)).size >= 2 && new Set(l.map(k => LOOKS[k].hair)).size >= 3) return l;
  }
}

function attempt(base, look) {
  const ps = [];
  for (let i = 0; i < 8; i++) {
    const jit = i < 5 ? 0 : ri(-1, 1);
    ps.push(makePlayer(rng, { id: i, pos: POS[i], age: ageFor(i), ovr: base + OFF[i] + jit, look: look[i], club: 0 }));
  }
  return ps;
}

function acceptable(ps, base) {
  const st = { proId: -1, players: ps, clubs: [{ squad: [0, 1, 2, 3, 4, 5, 6, 7] }] };
  const lu = bestFive(st, 0);
  for (let i = 0; i < 5; i++) if (lu[i] !== i) return false;
  let s = 0;
  for (let i = 0; i < 5; i++) s += slotOverall(ps[i], i);
  if (Math.round(s / 5) !== base) return false;
  for (let b = 5; b < 8; b++) {
    for (let i = 0; i < 5; i++) {
      if (POS[i] !== POS[b]) continue;
      const d = overall(ps[i]) - overall(ps[b]);
      if (d < 1 || d > 7) return false;
    }
  }
  return ps[0].gk >= 55 && ps[5].gk >= 50;
}

// Only when run (tools/teams_test.mjs imports NAMES to check the squads against these lists).
if (process.argv[1] && process.argv[1].endsWith('gen_nations.mjs')) {
  const out = [];
  for (let n = 0; n < NATIONS.length; n++) {
    const c = NATIONS[n], names = NAMES[c.code];
    if (!names || names[0].length !== 12 || names[1].length !== 8) throw new Error(`names for ${c.code}`);
    const firsts = shuffled(names[0]), surnames = shuffled(names[1]), look = looks();
    let ps = null;
    for (let tries = 0; tries < 500 && !ps; tries++) {
      const t = attempt(c.base, look);
      if (acceptable(t, c.base)) ps = t;
    }
    if (!ps) throw new Error(`no squad for ${c.name}`);
    out.push(`  // ${16 + n} ${c.name} (${c.stars} star, base ${c.base})`);
    out.push('  [');
    for (let i = 0; i < 8; i++) {
      const p = ps[i];
      out.push(`    { first: '${firsts[i]}', name: '${surnames[i]}', pos: ${p.pos}, age: ${p.age}, ` +
        `pac: ${p.pac}, sho: ${p.sho}, pas: ${p.pas}, def: ${p.def}, gk: ${p.gk}, look: ${p.look} },`);
    }
    out.push('  ],');
  }
  console.log(`export const NATION_ROSTERS = [\n${out.join('\n')}\n];`);
}
