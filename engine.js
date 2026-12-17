// Движок боя AniMatrix. Правила взяты из описания классов и логов боя.
// Работает и в браузере (window.AniEngine), и в Node (тесты).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.AniEngine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const CLASSES = ['Дамагер', 'Танк', 'Саппорт', 'Гибрид'];
  const RANKS = ['SSS', 'SS', 'S', 'A', 'B', 'C', 'D', 'E', 'F'];

  // Настройки по умолчанию: множители из таблицы игрока, лимит 10 ходов на двоих со слов игрока.
  const DEFAULTS = {
    maxMoves: 10,
    runs: 400,
    formula: {
      'Дамагер': { bm: 3, hp: 1 },
      'Танк': { bm: 5, hp: 1 },
      'Саппорт': { bm: 5, hp: 1.15 },
      'Гибрид': { bm: 4, hp: 1 },
    },
  };

  const DODGE = {
    'Дамагер': [0.08, 0.12],
    'Танк': [0.05, 0.10],
    'Саппорт': [0.10, 0.20],
    'Гибрид': [0.10, 0.10],
  };

  // Наборы правил боя по сезонам (tickets/battle-rules-v2.md): 1 — до «Зимний 2026/2027», 2 — с него.
  // Сезон без поля rules считается по правилам 1.
  const CURRENT_RULES = 2;
  const seasonRules = (season) => (season ? (season.rules === 2 ? 2 : 1) : CURRENT_RULES);

  // Цепочка преимуществ (правила 2): каждый класс бьёт следующего на 10 % сильнее.
  const CHAIN_NEXT = { 'Дамагер': 'Саппорт', 'Саппорт': 'Гибрид', 'Гибрид': 'Танк', 'Танк': 'Дамагер' };
  const chainBonus = (attacker, target, rules) => (rules >= 2 && !!CHAIN_NEXT[attacker.cls] && CHAIN_NEXT[attacker.cls] === target.cls ? 1.1 : 1);

  const randomDice = {
    chance: (_tag, p) => Math.random() < p,
    between: (_tag, a, b) => a + Math.random() * (b - a),
  };

  function makeFighter(hero) {
    return {
      name: hero.name,
      cls: hero.cls,
      bm: hero.bm,
      hp: hero.hp,
      maxHp: hero.hp,
      moves: 0,
      healFactor: 1,   // правила 1: снижается навсегда, когда танк поглощает удар этого бойца
      healCut: false,  // правила 2: следующее лечение этого бойца ×0.3 (танк поглотил его удар)
      blockNext: false, // правила 1: 10% БМ заблокировано на следующий удар
    };
  }

  function heal(f, percent) {
    let factor = f.healFactor;
    if (f.healCut) { factor = 0.3; f.healCut = false; }
    f.hp = Math.min(f.maxHp, f.hp + f.maxHp * percent * factor);
  }

  // Поглощение цели. Срабатывает и на отражённый урон: в логе Рюк поглотил часть отражения.
  function absorb(target, attacker, dmg, dice, rules) {
    if (target.cls === 'Танк' && dice.chance('absorb', 0.40)) {
      if (rules >= 2) attacker.healCut = true;
      else attacker.healFactor = 0.7;
      return dmg * 0.7;
    }
    if (target.cls === 'Гибрид' && dice.chance('absorb', 0.30)) return dmg * 0.65;
    return dmg;
  }

  // Один удар: уклонение, бонус цепочки, блок саппорта, поглощение, урон и реакция цели.
  // reactions = false для контрудара, чтобы ответы не шли по кругу.
  function strike(attacker, target, raw, dice, reactions, rules) {
    const dodge = dice.between('dodgeValue', DODGE[target.cls][0], DODGE[target.cls][1]);
    if (dice.chance('dodge', dodge)) return false;

    // Правила 2: +10 % идёт и на контрудар, до поглощения (логи «Зимний 2026/2027»: 351.6к × 0.7 = 246к).
    let dmg = raw * chainBonus(attacker, target, rules);
    // Правила 2: саппорт блокирует 25 % этого же удара (и контрудара) и лечится на 8 % — сообщение идёт до урона.
    if (rules >= 2 && target.cls === 'Саппорт' && dice.chance('supportHit', 0.25)) {
      dmg *= 0.75;
      heal(target, 0.08);
    }

    target.hp -= absorb(target, attacker, dmg, dice, rules);
    if (target.hp <= 0 || !reactions) return true;

    if (target.cls === 'Гибрид' && dice.chance('reflect', 0.20)) {
      // Отражается 30% от урона до поглощения: 29к от удара 95.6к в логе Арахабаки. Бонус цепочки на отражение не идёт.
      attacker.hp -= absorb(attacker, target, dmg * 0.3, dice, rules);
    } else if (target.cls === 'Танк' && dice.chance('counter', 0.35)) {
      strike(target, attacker, target.bm * 0.8, dice, false, rules);
    } else if (rules < 2 && target.cls === 'Саппорт' && dice.chance('supportHit', 0.25)) {
      heal(target, 0.08);
      attacker.blockNext = true;
    }
    return true;
  }

  function takeMove(a, d, dice, rules) {
    a.moves += 1;

    // Лечение идёт перед ударом каждый второй свой ход: в логе Карл Фрица ход 3.
    if (a.cls === 'Саппорт' && a.moves % 2 === 0) {
      heal(a, dice.between('heal', 0.08, 0.12));
    }

    let raw = a.bm;
    if (a.blockNext) { raw *= 0.9; a.blockNext = false; }
    if (a.cls === 'Дамагер' && dice.chance('crit', 0.35)) raw *= 2;
    if (a.cls === 'Гибрид' && dice.chance('power', rules >= 2 ? 0.25 : 0.20)) raw *= dice.between('powerValue', 1.6, 1.9);

    const hit = strike(a, d, raw, dice, true, rules);

    // Повторный удар всегда от базовых 50% БМ, без крита: 1.3к при БМ 2.6к в логе Ифрита.
    // Идёт после контрудара танка: лог 4 «Зимний 2026/2027».
    if (hit && a.hp > 0 && d.hp > 0 && a.cls === 'Дамагер' && dice.chance('repeat', 0.20)) {
      strike(a, d, a.bm * 0.5, dice, true, rules);
    }
  }

  // Возвращает 1, если победил первый герой, 0 — второй, 0.5 — ничья.
  // Первый герой — нападающий. onMove нужен тестам, чтобы сверять ЖВ после каждого хода.
  // opts.rules — набор правил (1 или 2), по умолчанию текущий.
  function fight(heroA, heroB, opts) {
    const o = opts || {};
    const dice = o.dice || randomDice;
    const maxMoves = o.maxMoves || DEFAULTS.maxMoves;
    const rules = o.rules || CURRENT_RULES;
    const a = makeFighter(heroA);
    const b = makeFighter(heroB);

    for (let move = 1; move <= maxMoves; move++) {
      const attacking = move % 2 === 1 ? a : b;
      const defending = move % 2 === 1 ? b : a;
      takeMove(attacking, defending, dice, rules);
      if (o.onMove) o.onMove(move, a.hp, b.hp);
      if (a.hp <= 0 || b.hp <= 0) break;
    }

    if (a.hp <= 0 && b.hp <= 0) return 0.5;
    if (b.hp <= 0) return 1;
    if (a.hp <= 0) return 0;
    if (a.hp === b.hp) return 0.5;
    return a.hp > b.hp ? 1 : 0;
  }

  // Бой без навыков: нет уклонений и срабатываний по шансу. Остаётся только лечение
  // саппорта каждый второй ход, оно гарантировано и берётся по среднему значению 10%.
  // Бонус цепочки (правила 2) — не шанс, он остаётся.
  const plainDice = {
    chance: () => false,
    between: (tag, a, b) => (tag === 'heal' ? (a + b) / 2 : a),
  };

  function plainFight(heroA, heroB, maxMoves, rules) {
    let hpA = heroA.hp;
    let hpB = heroB.hp;
    let moves = 0;
    const result = fight(heroA, heroB, {
      dice: plainDice,
      maxMoves,
      rules,
      onMove(move, a, b) { moves = move; hpA = a; hpB = b; },
    });
    return { result, moves, hpA: Math.max(0, hpA), hpB: Math.max(0, hpB) };
  }

  // Шанс победы A над B при нападении A.
  function duel(heroA, heroB, runs, opts) {
    let wins = 0;
    for (let i = 0; i < runs; i++) wins += fight(heroA, heroB, opts);
    return wins / runs;
  }

  function hashString(text) {
    let hash = 5381;
    for (const ch of text) hash = ((hash * 33) ^ ch.codePointAt(0)) >>> 0;
    return hash;
  }

  // Кубики с зерном (mulberry32): одно зерно всегда даёт одну и ту же серию бросков.
  function seededDice(seed) {
    let s = seed >>> 0;
    const next = () => {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    return {
      chance: (_tag, p) => next() < p,
      between: (_tag, a, b) => a + next() * (b - a),
    };
  }

  // Результат пары зависит только от её статов. Так у героев с теми же статами шанс не
  // меняется от сезона к сезону, и места сдвигаются из-за новых героев, а не из-за случайности.
  // Ключ и зерно пары. У правил 1 ключ прежний: готовые расчёты прошлых сезонов остаются в силе.
  const pairKey = (heroA, heroB, runs, maxMoves, rules) => `${heroA.cls}:${heroA.bm}:${heroA.hp}|${heroB.cls}:${heroB.bm}:${heroB.hp}|${runs}|${maxMoves}${rules === 1 ? '' : `|r${rules}`}`;

  function createPairRates() {
    const cache = new Map();
    return (heroA, heroB, runs, maxMoves, rules = CURRENT_RULES) => {
      const key = pairKey(heroA, heroB, runs, maxMoves, rules);
      if (!cache.has(key)) {
        cache.set(key, duel(heroA, heroB, runs, { maxMoves, rules, dice: seededDice(hashString(key)) }));
      }
      return cache.get(key);
    };
  }

  // Очки быстрой оценки. Сравнение «N×БМ₁ − ЖВ₂ против N×БМ₂ − ЖВ₁» равно сравнению N×БМ + ЖВ.
  function formulaScore(hero, formula) {
    const f = (formula || DEFAULTS.formula)[hero.cls];
    return f.bm * hero.bm + f.hp * hero.hp;
  }

  // Рост характеристик из логов: +30% от базы за уровень, скин (🎭) даёт +15%.
  function levelFactor(level, hasSkin) {
    return (1 + 0.3 * (level - 1)) * (hasSkin ? 1.15 : 1);
  }

  // Прирост за уровень округляется вниз, поэтому у слабых рангов база ищется подбором:
  // Сайпер 3505 на 45 ур. — это база 249 и прирост 74 за уровень.
  function toBase(value, level, hasSkin) {
    const estimate = Math.round(value / levelFactor(level, hasSkin));
    if (hasSkin || level <= 1) return estimate;
    for (const shift of [0, 1, -1, 2, -2, 3, -3, 4, -4]) {
      const base = estimate + shift;
      if (base + (level - 1) * Math.floor((base * 3) / 10) === value) return base;
    }
    return estimate;
  }

  const num = (s) => parseInt(String(s).replace(/[^\d]/g, ''), 10);

  function normalizeClass(text) {
    return CLASSES.find((c) => text.includes(c)) || null;
  }

  const CATALOG_RANK = /РАНГ\s+([A-ZА-Я]+)\s*\((\d+)\)/iu;
  const CATALOG_HERO = /^(?:\d+[.)]\s*)?(.+?):?\s*[^\p{L}\d)]*БМ\s*(\d[\d,.\s]*\d|\d)\D.*?ЖВ\s*(\d[\d,.\s]*\d|\d)\D.*?(Дамагер|Танк|Саппорт|Гибрид)/u;
  const BATTLE_LINE = /атакует|Нанёс|Промах|Победа|Отражение|поглотил|восстановил/;
  // Списки ивент-тайтлов: ранг в скобках у каждого героя, а тайтл строкой выше списка.
  // «1. Адам Смэшер (S): 💥 15,850, ❤️ 43,100, 🔥 Дамагер»
  const LISTED_HERO = /^(?:\d+[.)]\s*)?(.+?)\s*\(([A-ZА-Я]{1,3})\)\s*:?\s*[^\p{L}\d]*(?:БМ\s*)?(\d[\d,.\s]*\d|\d)\D.*?(\d[\d,.\s]*\d|\d)\D.*?(Дамагер|Танк|Саппорт|Гибрид)/u;

  // Ранг могут набрать похожими русскими буквами: «В» и «С» вместо B и C.
  const latinRank = (rank) => rank.toUpperCase().replace(/[АВСЕ]/g, (c) => ({ А: 'A', В: 'B', С: 'C', Е: 'E' }[c]));

  // Строка списка с рангом в скобках. Скобки с другим текстом относятся к имени героя.
  function matchListed(line) {
    const m = line.match(LISTED_HERO);
    return m && RANKS.includes(latinRank(m[2])) ? m : null;
  }

  // Сколько героев каталог объявляет на каждом ранге: «РАНГ SSS(8)» → {SSS: 8}.
  function catalogCounts(text) {
    const counts = {};
    for (const line of text.split(/\r?\n/)) {
      const m = line.match(CATALOG_RANK);
      if (m) counts[latinRank(m[1])] = parseInt(m[2], 10);
    }
    return counts;
  }

  // Чего не хватает в строке, похожей на героя.
  function lineProblem(line) {
    const missing = [];
    if (!/БМ\s*\d/.test(line)) missing.push('БМ');
    if (!/ЖВ\s*\d/.test(line)) missing.push('ЖВ');
    if (!normalizeClass(line)) missing.push('класс');
    return missing.length ? `Нет: ${missing.join(', ')}` : 'Строка написана не так, как в каталоге';
  }

  // Разбирает сообщения бота построчно: каталог, карты обоих видов и блоки героев из логов боя.
  // Для каждой строки возвращает статус: ok, dup, bad, header, part (часть карты) или empty.
  // Тайтл из поля формы подставляется героям, у которых своего тайтла в тексте нет.
  function parseDetailed(text, defaultTitle) {
    const heroes = [];
    const lines = text.split(/\r?\n/).map((l) => l.trim());
    const marks = lines.map(() => ({ status: 'empty' }));
    const gaps = [];
    const seen = new Map();
    const hasCards = lines.some((l) => /🧩/.test(l));
    const add = (hero, index) => {
      if (!hero.title && defaultTitle) hero.title = defaultTitle;
      const key = `${hero.name}|${hero.rank}|${hero.bm}|${hero.hp}`;
      if (seen.has(key)) {
        marks[index] = { status: 'dup', reason: `Повтор строки ${seen.get(key) + 1}, герой уже учтён` };
        return;
      }
      seen.set(key, index);
      heroes.push(hero);
      marks[index] = { status: 'ok', hero };
    };
    let catalogRank = '';
    let lastNumber = 0;
    let listTitle = '';
    let listedCount = 0;

    for (let i = 0; i < lines.length; i++) {
      if (marks[i].status === 'part' || !lines[i] || /^[—–\-_=\s]+$/.test(lines[i])) continue;

      const listed = matchListed(lines[i]);
      if (listed) {
        listedCount += 1;
        add({
          name: listed[1].trim(), bm: num(listed[3]), hp: num(listed[4]), rank: latinRank(listed[2]), cls: listed[5], title: listTitle,
        }, i);
        continue;
      }

      const nextLine = lines.slice(i + 1).find((l) => l && !/^[—–\-_=\s]+$/.test(l));
      if (nextLine && matchListed(nextLine) && !/🧩/.test(lines[i])) {
        listTitle = lines[i].replace(/^[^\p{L}\d]+/u, '').trim();
        marks[i] = { status: 'title', reason: `Тайтл ${listTitle}` };
        continue;
      }

      const rankHeader = lines[i].match(CATALOG_RANK);
      if (rankHeader) {
        catalogRank = latinRank(rankHeader[1]);
        lastNumber = 0;
        marks[i] = { status: 'header', reason: `Ранг ${catalogRank}` };
        continue;
      }

      const numbered = lines[i].match(/^(\d+)[.)]/);
      if (numbered && catalogRank) {
        const number = parseInt(numbered[1], 10);
        if (number > lastNumber + 1) gaps.push({ rank: catalogRank, from: lastNumber + 1, to: number - 1 });
        lastNumber = number;
      }

      const row = lines[i].match(CATALOG_HERO);
      if (row && catalogRank) {
        add({ name: row[1].trim(), bm: num(row[2]), hp: num(row[3]), rank: catalogRank, cls: row[4], title: '' }, i);
        continue;
      }
      if (row) {
        marks[i] = { status: 'bad', reason: 'Выше нет строки с рангом, например «РАНГ SSS(8)»' };
        continue;
      }

      const nameMatch = lines[i].match(/🧩\s*(.+)$/);
      if (!nameMatch) {
        const looksLikeHero = /БМ|ЖВ|💥|❤/.test(lines[i]) || (numbered && !hasCards);
        if (looksLikeHero && !hasCards && !BATTLE_LINE.test(lines[i])) {
          marks[i] = { status: 'bad', reason: lineProblem(lines[i]) };
        }
        continue;
      }

      const hero = { name: nameMatch[1].trim(), bm: 0, hp: 0, rank: '', cls: '', title: '' };
      let level = 1;
      let hasSkin = false;

      for (let j = i + 1; j < Math.min(i + 10, lines.length); j++) {
        const line = lines[j];
        if (/🧩|Схватка|История|👑|💢|атакует|НОВЫЙ/.test(line) || CATALOG_RANK.test(line) || CATALOG_HERO.test(line)) break;
        marks[j] = { status: 'part' };
        if (/🎭/.test(line)) hasSkin = true;
        const inline = line.match(/💥\s*([\d,\s]+?)\s*×\s*❤️?\s*([\d,\s]+)/);
        if (inline) { hero.bm = num(inline[1]); hero.hp = num(inline[2]); continue; }
        const bm = line.match(/💥\s*([\d,]+)/);
        if (bm) hero.bm = num(bm[1]);
        const hp = line.match(/❤️?\s*([\d,]+)/);
        if (hp) hero.hp = num(hp[1]);
        const rank = line.match(/📯\s*([A-Z]+)-Ранг/);
        if (rank) hero.rank = rank[1];
        const lvl = line.match(/🧬\s*(\d+)\s*ур/);
        if (lvl) level = parseInt(lvl[1], 10);
        const cls = normalizeClass(line);
        if (cls) hero.cls = cls;
        const title = line.match(/🥡\s*(.+)$/);
        if (title) hero.title = title[1].trim();
        // Во втором виде карт тайтл идёт отдельной строкой после класса, с символом ┗/└.
        if (!title && hero.cls && !cls && /^[└┗]/.test(line) && !hero.title) {
          hero.title = line.replace(/^[└┗]\s*/, '').replace(/^\S*🥡\S*\s*/, '').trim();
        }
      }

      if (!hero.bm || !hero.hp || !hero.rank || !hero.cls) {
        const missing = [];
        if (!hero.bm) missing.push('БМ');
        if (!hero.hp) missing.push('ЖВ');
        if (!hero.rank) missing.push('ранг');
        if (!hero.cls) missing.push('класс');
        marks[i] = { status: 'bad', reason: `В карте нет: ${missing.join(', ')}` };
        continue;
      }
      if (level > 1 || hasSkin) {
        hero.bm = toBase(hero.bm, level, hasSkin);
        hero.hp = toBase(hero.hp, level, hasSkin);
      }
      if (hasSkin) hero.skin = true;
      add(hero, i);
    }
    return { heroes, lines: marks, gaps, listedCount };
  }

  const parseMessages = (text, defaultTitle) => parseDetailed(text, defaultTitle).heroes;

  const NO_TITLE = 'Без тайтла';
  const SKIN_BONUS = 1.15;

  const normName = (s) => String(s).toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();

  // Обрезанное имя из таблицы («Имир Фриц Тита…») считается тем же героем, что и полное.
  function sameName(a, b) {
    const x = normName(a);
    const y = normName(b);
    if (x === y) return true;
    if (x.endsWith('…')) return y.startsWith(x.slice(0, -1));
    if (y.endsWith('…')) return x.startsWith(y.slice(0, -1));
    return false;
  }

  function titleDocId(title) {
    return 't-' + hashString(title).toString(36);
  }

  // Места без пропусков: равные делят место, следующий получает номер на единицу больше (1, 1, 2, 3, 3, 4).
  function sharedPlaces(order, isSame) {
    const places = new Map();
    let place = 0;
    order.forEach((hero, i) => {
      if (i === 0 || !isSame(order[i - 1], hero)) place += 1;
      places.set(hero.key, place);
    });
    return places;
  }

  // Находит героев в прошлом сезоне. Сначала ищет в том же тайтле: в разных аниме бывают тёзки
  // одного ранга. Если там нет, герой мог переехать, поэтому подходит ещё не занятый тёзка.
  function matchSeason(current, old) {
    const byRank = new Map();
    old.forEach((o) => byRank.set(o.rank, [...(byRank.get(o.rank) || []), o]));
    const free = new Set(old);
    const found = new Map();
    const take = (hero, fits) => {
      const match = (byRank.get(hero.rank) || []).find((o) => free.has(o) && sameName(o.name, hero.name) && fits(o));
      if (!match) return;
      free.delete(match);
      found.set(hero, match);
    };
    current.forEach((hero) => take(hero, (o) => normName(o.title) === normName(hero.title)));
    current.forEach((hero) => { if (!found.has(hero)) take(hero, () => true); });
    return found;
  }

  // Версия героя со скином: отдельная строка топа с +15%, места других героев она не занимает.
  function skinVersion(hero) {
    // Поправка нужна для половин: 52250 × 1.15 в дробных числах даёт 60087.49999, а должно округлиться до 60088.
    const boost = (value) => Math.round(value * SKIN_BONUS + 1e-6);
    return {
      ...hero,
      bm: boost(hero.bm),
      hp: boost(hero.hp),
      isSkin: true,
      baseKey: hero.key,
      key: `${hero.key}~skin`,
    };
  }

  // Вставляет строки вне нумерации в порядок топа. extras идут от сильных к слабым, slotOf даёт
  // номер обычного героя, перед которым строка встаёт по силе. Скин даёт всем одинаковые +15%,
  // поэтому версии со скином идут в порядке своих базовых героев: те же строки таблицы,
  // но кто на какой стоит, решает топ без скинов.
  function seatOffTop(order, extras, slotOf) {
    const baseIndex = new Map(order.map((h, i) => [h.key, i]));
    const hasBase = (h) => baseIndex.has(h.baseKey);
    const byBase = extras.filter(hasBase).sort((a, b) => baseIndex.get(a.baseKey) - baseIndex.get(b.baseKey));
    const slots = byBase.map(slotOf).sort((a, b) => a - b);
    const seat = new Map(byBase.map((h, i) => [h.key, slots[i]]));
    let next = 0;
    const lineup = extras.map((h) => (hasBase(h) ? byBase[next++] : h));
    const slotFor = (h) => (seat.has(h.key) ? seat.get(h.key) : slotOf(h));
    const merged = [];
    for (let i = 0; i <= order.length; i++) {
      merged.push(...lineup.filter((h) => slotFor(h) === i));
      if (i < order.length) merged.push(order[i]);
    }
    return merged;
  }

  // Порядок тайтлов: по алфавиту, числу героев или дате. По дате dir = 1 ставит сверху новые,
  // dir = -1 старые. Тайтлы без даты всегда в конце, а внутри одной даты порядок задаёт
  // position, который меняется перетаскиванием.
  function sortTitles(docs, mode, dir) {
    const sign = dir === -1 ? -1 : 1;
    const alpha = (a, b) => String(a.title).localeCompare(String(b.title), 'ru');
    const count = (d) => (d.heroes || []).length;
    const position = (d) => (typeof d.position === 'number' ? d.position : Infinity);
    return [...docs].sort((a, b) => {
      if (mode === 'count') return ((count(b) - count(a)) * sign) || alpha(a, b);
      if (mode === 'date') {
        const dateA = String(a.addedAt || '');
        const dateB = String(b.addedAt || '');
        if (dateA !== dateB) {
          if (!dateA) return 1;
          if (!dateB) return -1;
          return dateB.localeCompare(dateA) * sign;
        }
        const pa = position(a);
        const pb = position(b);
        return (pa === pb ? 0 : pa - pb) || alpha(a, b);
      }
      return alpha(a, b) * sign;
    });
  }

  // Что поменять, чтобы тайтл встал на новое место в списке по дате. Дата меняется, только если
  // иначе тайтл не удержится между соседями, а position пересчитывается внутри его даты.
  function planTitleMove(sorted, id, toIndex, dir) {
    const moved = sorted.find((d) => d.id === id);
    const list = sorted.filter((d) => d.id !== id);
    const index = Math.max(0, Math.min(toIndex, list.length));
    const prev = list[index - 1];
    const next = list[index];
    const dateOf = (d) => (d && d.addedAt) || '';
    // Может ли дата first стоять в списке раньше даты second или рядом с ней.
    const inOrder = (first, second) => {
      if (first === second || !second) return true;
      if (!first) return false;
      return dir === -1 ? first < second : first > second;
    };
    let date = dateOf(moved);
    const fits = (!prev || inOrder(dateOf(prev), date)) && (!next || inOrder(date, dateOf(next)));
    if (!fits) date = prev ? dateOf(prev) : dateOf(next);
    list.splice(index, 0, moved);

    const changes = [];
    let position = 0;
    list.forEach((doc) => {
      const isMoved = doc.id === id;
      if ((isMoved ? date : dateOf(doc)) !== date) return;
      const fields = {};
      if (doc.position !== position) fields.position = position;
      if (isMoved && date !== dateOf(moved)) fields.addedAt = date || null;
      if (Object.keys(fields).length) changes.push({ id: doc.id, fields });
      position += 1;
    });
    return changes;
  }

  const cloneDocs = (titles) => titles.map((t) => ({ ...t, heroes: (t.heroes || []).map((h) => ({ ...h })) }));

  // Что станет с базой после добавления героев. Точная копия не добавляется нигде,
  // даже если список вставили под другим тайтлом. Статы обновляются только внутри
  // своего тайтла: герой с тем же именем из другого аниме считается отдельным.
  function planImport(titles, parsed) {
    const docs = cloneDocs(titles);
    const changed = new Set();
    const counts = { added: 0, updated: 0, skipped: 0, moved: 0 };
    const used = new Set();

    const docFor = (title) => {
      let doc = docs.find((d) => normName(d.title) === normName(title));
      if (!doc) { doc = { id: titleDocId(title), title, heroes: [] }; docs.push(doc); }
      return doc;
    };
    const moveTo = (from, hero, title) => {
      from.heroes.splice(from.heroes.indexOf(hero), 1);
      const target = docFor(title);
      target.heroes.push(hero);
      changed.add(from);
      changed.add(target);
    };

    parsed.forEach((p) => {
      const title = p.title || NO_TITLE;
      const candidates = [];
      docs.forEach((doc) => doc.heroes.forEach((hero) => {
        if (!used.has(hero) && hero.rank === p.rank && sameName(hero.name, p.name)) candidates.push({ doc, hero });
      }));
      const isExact = (c) => c.hero.bm === p.bm && c.hero.hp === p.hp;
      const inSameTitle = (c) => normName(c.doc.title) === normName(title) || c.doc.title === NO_TITLE || title === NO_TITLE;
      const exact = candidates.find(isExact);
      const match = exact || candidates.find(inSameTitle);

      if (!match) {
        const doc = docFor(title);
        const fresh = { name: p.name, bm: p.bm, hp: p.hp, rank: p.rank, cls: p.cls };
        if (p.skin) fresh.skin = true;
        if (p.event) fresh.event = true;
        doc.heroes.push(fresh);
        used.add(fresh);
        changed.add(doc);
        counts.added += 1;
        return;
      }

      const { doc, hero } = match;
      used.add(hero);
      if (normName(hero.name).endsWith('…') && !normName(p.name).endsWith('…')) { hero.name = p.name; changed.add(doc); }
      if (p.skin && !hero.skin) { hero.skin = true; changed.add(doc); }
      if (p.event && !hero.event) { hero.event = true; changed.add(doc); }

      if (exact) counts.skipped += 1;
      else {
        hero.bm = p.bm;
        hero.hp = p.hp;
        hero.cls = p.cls;
        changed.add(doc);
        counts.updated += 1;
      }
      if (doc.title === NO_TITLE && title !== NO_TITLE) {
        moveTo(doc, hero, title);
        counts.moved += 1;
      }
    });

    const list = [...changed];
    return {
      ...counts,
      writes: list.filter((d) => d.heroes.length),
      deletes: list.filter((d) => !d.heroes.length),
    };
  }

  // Убирает точные копии: то же имя, ранг и статы. Остаётся копия с тайтлом и полным именем,
  // скин и место из таблицы переходят к ней.
  function removeDuplicates(titles) {
    const docs = cloneDocs(titles);
    const changed = new Set();
    let removed = 0;
    const score = (e) => (e.doc.title === NO_TITLE ? 0 : 2) + (normName(e.hero.name).endsWith('…') ? 0 : 1);
    const entries = [];
    docs.forEach((doc) => doc.heroes.forEach((hero) => entries.push({ doc, hero })));
    entries.sort((a, b) => score(b) - score(a));

    const buckets = new Map();
    entries.forEach((e) => {
      const key = `${e.hero.rank}|${e.hero.bm}|${e.hero.hp}`;
      if (!buckets.has(key)) buckets.set(key, []);
      const bucket = buckets.get(key);
      const keeper = bucket.find((k) => sameName(k.hero.name, e.hero.name));
      if (!keeper) { bucket.push(e); return; }
      if (e.hero.skin) keeper.hero.skin = true;
      if (e.hero.event) keeper.hero.event = true;
      if (e.hero.myPlace && !keeper.hero.myPlace) keeper.hero.myPlace = e.hero.myPlace;
      changed.add(keeper.doc);
      e.doc.heroes.splice(e.doc.heroes.indexOf(e.hero), 1);
      changed.add(e.doc);
      removed += 1;
    });

    const list = [...changed];
    return { removed, writes: list.filter((d) => d.heroes.length), deletes: list.filter((d) => !d.heroes.length) };
  }

  // ---------- Выгрузка топа для Telegram ----------

  const CLASS_ICONS = { 'Дамагер': '🔥', 'Танк': '🛡', 'Саппорт': '☘️', 'Гибрид': '☯️' };
  const CLASS_GENITIVE = { 'Дамагер': 'Дамагеров', 'Танк': 'Танков', 'Саппорт': 'Саппортов', 'Гибрид': 'Гибридов' };
  const CLASS_PLURAL = { 'Дамагер': 'Дамагеры', 'Танк': 'Танки', 'Саппорт': 'Саппорты', 'Гибрид': 'Гибриды' };
  const SKIN_MARK = '🎭';
  const EVENT_MARK = '🎎';
  // В сообщении Telegram до 4096 знаков, запас оставлен на правки перед отправкой.
  const MESSAGE_LIMIT = 4000;
  const ARTICLE_LIMIT = 30000;

  const groupNumber = (n) => Math.round(n).toLocaleString('en-US');

  // Заголовок как в статьях игрока: «Топ 🔥Дамагеров SSS-Ранга.» или «Топ 🔥Дамагеров F-S рангов».
  function exportTitle(cls, ranks) {
    const head = `Топ ${CLASS_ICONS[cls]}${CLASS_GENITIVE[cls]}`;
    if (ranks.length === 1) return `${head} ${ranks[0]}-Ранга.`;
    const ordered = RANKS.filter((r) => ranks.includes(r));
    const first = RANKS.indexOf(ordered[0]);
    const solid = ordered.every((r, i) => RANKS.indexOf(r) === first + i);
    const list = solid ? `${ordered[ordered.length - 1]}-${ordered[0]}` : [...ordered].reverse().join(', ');
    return `${head} ${list} рангов`;
  }

  const exportCaption = (cls, rank) => `Лучшие ${rank}-Ранг ${CLASS_ICONS[cls]} ${CLASS_PLURAL[cls]}.`;

  const winsText = (row) => (row.wins === null || row.wins === undefined ? '🏆 —' : `🏆 ${(row.wins * 100).toFixed(1)}%`);

  // Ячейки одной строки: место со сдвигом или значок, герой, БМ, ЖВ, доля побед, тайтл.
  function exportCells(row) {
    const place = row.shift ? `${row.place} ${row.shift}` : String(row.place);
    return [place, row.name, `💥 БМ ${groupNumber(row.bm)}`, `❤️ ЖВ ${groupNumber(row.hp)}`, winsText(row), row.title || ''];
  }

  function exportLine(row) {
    const [, name, bm, hp, wins, title] = exportCells(row);
    const mark = typeof row.place === 'number' ? `${row.place}.` : row.place;
    return `${mark}${row.shift ? ` ${row.shift}` : ''} ${name} — ${bm} ${hp} ${wins}${title ? ` — ${title}` : ''}`;
  }

  // Оставляет первые count мест. Герои с общим местом не разделяются, а строки без номера
  // остаются, только если стоят выше последнего выбранного места.
  function limitPlaces(rows, count) {
    if (!count) return rows;
    let last = -1;
    let cut = false;
    rows.forEach((row, i) => {
      if (typeof row.place !== 'number') return;
      if (row.place <= count) last = i;
      else cut = true;
    });
    return cut ? rows.slice(0, last + 1) : rows;
  }

  // Строка над таблицей. Значки объясняются, только если они есть в выгрузке.
  function exportNote(sections, info) {
    const rows = sections.flatMap((s) => s.rows);
    const parts = [];
    parts.push(info.seasonName ? `Сезон «${info.seasonName}», сохранён ${info.date}.` : `Обновлено ${info.date}.`);
    parts.push(`Статы на 1 уровне, ${info.plain ? 'навыки не учтены' : 'учтены навыки'}.`);
    if (rows.some((r) => r.wins !== null && r.wins !== undefined)) {
      parts.push('🏆 доля побед против героев этого ранга и класса.');
      if (info.plain) parts.push('Без навыков она считается по одному точному бою за каждую сторону: часто исход решает первый удар, а не большой перевес в силе.');
    }
    // Близких героев порядок ставит формула, поэтому сосед ниже может иметь чуть больший процент.
    const inverted = sections.some((s) => {
      const places = s.rows.filter((r) => typeof r.place === 'number');
      return places.some((r, i) => i > 0 && r.wins > places[i - 1].wins);
    });
    if (inverted) parts.push(info.plain ? 'Места идут по очкам формулы, поэтому проценты могут идти не по убыванию.' : 'При почти равных процентах порядок решают очки формулы.');
    if (rows.some((r) => r.shift)) parts.push(`▲▼ сдвиг места относительно сезона «${info.compareName}», 🆕 новый герой.`);
    const marks = [];
    if (rows.some((r) => r.place === SKIN_MARK)) marks.push(`${SKIN_MARK} скин (+15%)`);
    if (rows.some((r) => r.place === EVENT_MARK)) marks.push(`${EVENT_MARK} ивент-карта`);
    if (marks.length) parts.push(`${marks.join(', ')}: стоят по силе, но без номера места.`);
    const skinsInverted = sections.some((s) => {
      const skins = s.rows.filter((r) => r.place === SKIN_MARK);
      return skins.some((r, i) => i > 0 && r.wins > skins[i - 1].wins);
    });
    if (skinsInverted) parts.push(`${SKIN_MARK} идут в порядке тех же героев без скина, а их 🏆 посчитан против героев без скина, поэтому проценты могут идти не по убыванию.`);
    return parts.join(' ');
  }

  // Текст для обычных сообщений: длинный топ делится на части по целым строкам.
  function exportMessages(cls, sections, options) {
    const { limit, note } = options || {};
    const max = limit || MESSAGE_LIMIT;
    const title = exportTitle(cls, sections.map((s) => s.rank));
    const parts = [];
    let current = note ? `${title}\n${note}` : title;
    const add = (chunk, caption) => {
      if (current.length + chunk.length > max) {
        parts.push(current);
        current = `${title} (продолжение)${caption ? `\n\n${caption}` : ''}`;
      }
      current += chunk;
    };
    sections.forEach((section) => {
      const caption = exportCaption(cls, section.rank);
      section.rows.forEach((row, i) => {
        // Подпись ранга идёт вместе с первым героем, чтобы не остаться в конце сообщения одна.
        if (i === 0) add(`\n\n${caption}\n${exportLine(row)}`, '');
        else add(`\n${exportLine(row)}`, caption);
      });
    });
    parts.push(current);
    return parts;
  }

  const escapeHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  // Разметка для вставки в статью Telegram: заголовок, подпись и таблица на каждый ранг.
  // Редактор убирает классы и стили, поэтому здесь только простые теги.
  function exportHtml(cls, sections, note, collapsible) {
    const tables = sections.map((section) => {
      const rows = section.rows.map((row) => `<tr>${exportCells(row).map((c) => `<td>${escapeHtml(c)}</td>`).join('')}</tr>`).join('');
      const body = `<table><caption>${escapeHtml(exportCaption(cls, section.rank))}</caption><tbody>${rows}</tbody></table>`;
      const label = `${section.rank}-ранг`;
      return collapsible ? `<details><summary>${label}</summary>${body}</details>` : `<h2>${label}</h2>${body}`;
    });
    const intro = note ? `<p>${escapeHtml(note)}</p>` : '';
    return `<h1>${escapeHtml(exportTitle(cls, sections.map((s) => s.rank)))}</h1>${intro}${tables.join('')}`;
  }

  // Делит топ на статьи целыми рангами: в одном сообщении Telegram до 32 768 знаков.
  function exportArticles(cls, sections, limit) {
    const max = limit || ARTICLE_LIMIT;
    const parts = [];
    let current = [];
    let used = 0;
    sections.forEach((section) => {
      const size = exportMessages(cls, [section], { limit: Infinity })[0].length;
      if (current.length && used + size > max) {
        parts.push(current);
        current = [];
        used = 0;
      }
      current.push(section);
      used += size;
    });
    parts.push(current);
    return parts;
  }

  // ---------- Расчёт группы: общий для страницы и сборки сайта ----------

  function deriveHeroes(docs) {
    return docs.flatMap((t) => (t.heroes || []).map((h) => ({
      ...h,
      title: t.title,
      titleId: t.id,
      baseBm: h.bm,
      baseHp: h.hp,
      key: `${t.id}~${h.name}|${h.rank}|${h.bm}|${h.hp}`,
    })));
  }

  // Номера мест получают только обычные герои. Ивент-карты и версии со скином идут вне нумерации.
  const numberedHeroes = (group) => group.filter((h) => !h.event);
  const offTopHeroes = (group) => [...group.filter((h) => h.event), ...group.filter((h) => h.skin).map(skinVersion)];

  // Правила 1 — прежний ключ (готовые расчёты в data.json и браузере), иначе в ключе есть r2.
  function groupCacheKey(group, maxMoves, mode, runs, rules = CURRENT_RULES) {
    return [mode, runs, maxMoves, ...(rules === 1 ? [] : [`r${rules}`]),
      group.map((h) => `${h.key}:${h.bm}:${h.hp}:${h.skin ? 1 : 0}:${h.event ? 1 : 0}`).sort().join('^')].join('#');
  }

  // Маленькие группы считаются точнее: при 500 боях близких героев путает случайность.
  // Бюджет ограничивает время: до 5 млн боёв на топ и до 20 млн на спор при равных очках.
  const RUN_TIERS = [20000, 10000, 5000, 2000, 1000];
  function runsForGroup(size, mode, minRuns) {
    const budget = mode === 'tiebreak' ? 20000000 : 5000000;
    const fits = RUN_TIERS.find((runs) => runs * size * (size - 1) <= budget) || 0;
    return Math.max(minRuns, fits);
  }

  // Есть ли герои с разными статами и равными очками: без навыков их не различить.
  function hasEqualScores(group, formula) {
    const seen = new Map();
    return group.some((h) => {
      const p = Math.round(formulaScore(h, formula) * 1e3);
      const other = seen.get(p);
      if (other && (other.bm !== h.bm || other.hp !== h.hp)) return true;
      seen.set(p, h);
      return false;
    });
  }

  // Строка вне нумерации бьётся с обычными героями, кроме своей версии без скина.
  // В расчёт других героев она не входит, поэтому их места от неё не меняются.
  function offTopRow(version, pool, rate) {
    const rivals = pool.filter((h) => h.key !== version.baseKey);
    if (!rivals.length) return null;
    let atk = 0;
    let def = 0;
    rivals.forEach((rival) => {
      atk += rate(version, rival);
      def += 1 - rate(rival, version);
    });
    return { atk: atk / rivals.length, def: def / rivals.length, overall: (atk + def) / (2 * rivals.length) };
  }

  function collectGroupRows(group, atk, def) {
    const n = group.length;
    const rows = new Map();
    if (n < 2) return rows;
    group.forEach((h, k) => rows.set(h.key, {
      atk: atk[k] / (n - 1), def: def[k] / (n - 1), overall: (atk[k] + def[k]) / (2 * (n - 1)),
    }));
    return rows;
  }

  const groupError = (n, runs) => (n > 1 ? 0.5 / Math.sqrt(2 * (n - 1) * runs) : 0);

  // Сайт для игроков получает результаты готовыми: по числу на нападение и защиту,
  // порядок строк задан составом группы, поэтому ключи героев в файл не попадают.
  function packGroupResult(group, result) {
    const row = (h) => {
      const s = result.rows.get(h.key);
      return s ? [Number(s.atk.toFixed(7)), Number(s.def.toFixed(7))] : 0;
    };
    return { se: result.se, runs: result.runs, rows: [...numberedHeroes(group), ...offTopHeroes(group)].map(row) };
  }

  function unpackGroupResult(group, packed) {
    const rows = new Map();
    [...numberedHeroes(group), ...offTopHeroes(group)].forEach((h, i) => {
      const s = packed.rows[i];
      if (s) rows.set(h.key, { atk: s[0], def: s[1], overall: (s[0] + s[1]) / 2 });
    });
    return { rows, se: packed.se, runs: packed.runs };
  }

  const cacheHash = (key) => hashString(key).toString(36);

  // ---------- Карточка, коллекция и новости ----------

  // Постоянный адрес героя: статы могут меняться от сезона к сезону, а этот адрес нет.
  const heroId = (h) => `${h.rank}|${normName(h.title || NO_TITLE)}|${normName(h.name)}`;

  // Короткий код героя для ссылок Telegram и облака: там допустимы только латиница и цифры.
  const heroCode = (h) => hashString(heroId(h)).toString(36);

  // Коллекция для облака Telegram: коды через запятую, звёздочка после кода значит скин.
  // skinOnly — «только скин» (id → true): «код~»; старый разбор такой код не узнаёт и пропускает (tickets/skins-separate.md).
  function packCollection(collection, heroes, skinOnly) {
    const codes = new Set();
    heroes.forEach((h) => {
      const entry = collection[heroId(h)];
      if (entry) codes.add(heroCode(h) + (entry.skin ? '*' : ''));
      else if (skinOnly && skinOnly[heroId(h)] && h.skin) codes.add(`${heroCode(h)}~`);
    });
    return [...codes].sort().join(',');
  }

  // «Только скин» из той же строки облака: id → true. Герой, отмеченный и картой, сюда не попадает.
  function unpackSkinOnly(text, heroes) {
    const byCode = new Map(heroes.map((h) => [heroCode(h), heroId(h)]));
    const parts = String(text || '').split(',').filter(Boolean);
    const owned = new Set(parts.map((p) => p.replace(/\*$/, '')));
    const out = {};
    parts.forEach((part) => {
      if (!part.endsWith('~')) return;
      const code = part.slice(0, -1);
      const id = byCode.get(code);
      if (id && !owned.has(code)) out[id] = true;
    });
    return out;
  }

  // Сколько в коллекции карт и скинов: «только скин» — в скинах, не в картах.
  function collectionCounts(heroes, collection, skinOnly) {
    let cards = 0;
    let skins = 0;
    let only = 0;
    (heroes || []).forEach((h) => {
      const id = heroId(h);
      const entry = collection && collection[id];
      if (entry) { cards += 1; if (h.skin && entry.skin) skins += 1; }
      else if (h.skin && skinOnly && skinOnly[id]) { skins += 1; only += 1; }
    });
    return { cards, skins, only };
  }

  // Код героя, которого больше нет в базе, пропускается.
  function unpackCollection(text, heroes) {
    const byCode = new Map(heroes.map((h) => [heroCode(h), heroId(h)]));
    const collection = {};
    String(text || '').split(',').filter(Boolean).forEach((part) => {
      const skin = part.endsWith('*');
      const id = byCode.get(skin ? part.slice(0, -1) : part);
      if (id) collection[id] = { skin };
    });
    return collection;
  }

  // ---------- Переименование тайтла и героя (tickets/rename-title.md) ----------
  // Код героя зависит от названия тайтла и имени: после переименования картинки и владельцы (бот), коллекции (облако Telegram и
  // браузер), любимые и ссылки отрываются от героя. Поэтому в базе пишется журнал { from, to } — адреса героя до и после,
  // а в data.json идёт карта кодов { старый: новый }, по которой всё это переезжает. Сезонные снимки не трогаются.
  const codeOfId = (id) => hashString(String(id)).toString(36);
  const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj || {}, key);
  const cleanName = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();

  // Что станет после переименования. change: { kind: 'title', titleId, name } или
  // { kind: 'hero', titleId, hero: { name, rank, bm, hp }, name }. → { error } или
  // { doc: документ тайтла для записи, pairs: [{ from, to }] — адреса героев до и после, heroes: сколько героев затронуто }.
  // Слияние (имя совпало с другим тайтлом или героем того же ранга в тайтле) — отказ.
  function planRename(titles, change) {
    const name = cleanName(change && change.name);
    if (!name) return { error: 'Введи новое название.' };
    const doc = (titles || []).find((t) => t.id === (change && change.titleId));
    if (!doc) return { error: 'Такого тайтла уже нет в базе. Обнови страницу.' };
    const idOf = (title, hero) => heroId({ rank: hero.rank, title, name: hero.name });
    const diff = (pairs) => pairs.filter((p) => p.from !== p.to);

    if (change.kind === 'title') {
      if (doc.title === NO_TITLE) return { error: `«${NO_TITLE}» переименовать нельзя: туда попадают герои без тайтла.` };
      if (normName(name) === normName(NO_TITLE)) return { error: `Название «${NO_TITLE}» занято: так называется место для героев без тайтла.` };
      if (name === doc.title) return { error: 'Название не изменилось.' };
      const clash = titles.find((t) => t.id !== doc.id && normName(t.title) === normName(name));
      if (clash) return { error: `Тайтл «${clash.title}» уже есть. Переименование не объединяет тайтлы — выбери другое название.` };
      const list = (doc.heroes || []).map((h) => ({ ...h }));
      return {
        doc: { id: doc.id, title: name, heroes: list },
        pairs: diff(list.map((h) => ({ from: idOf(doc.title, h), to: idOf(name, h) }))),
        heroes: list.length,
      };
    }

    const want = (change && change.hero) || {};
    const list = (doc.heroes || []).map((h) => ({ ...h }));
    const index = list.findIndex((h) => h.name === want.name && h.rank === want.rank && h.bm === want.bm && h.hp === want.hp);
    if (index < 0) return { error: 'Такого героя уже нет в базе. Обнови страницу.' };
    const hero = list[index];
    if (name === hero.name) return { error: 'Имя не изменилось.' };
    const clash = list.find((h, i) => i !== index && h.rank === hero.rank && normName(h.name) === normName(name));
    if (clash) return { error: `В тайтле «${doc.title}» уже есть ${hero.rank}-герой «${clash.name}». Переименование не объединяет героев — выбери другое имя.` };
    list[index] = { ...hero, name };
    return { doc: { id: doc.id, title: doc.title, heroes: list }, pairs: diff([{ from: idOf(doc.title, hero), to: idOf(doc.title, list[index]) }]), heroes: 1 };
  }

  // Что затронет переименование по cards.json сайта: картинок (карта и скины) и игроков, у которых такие герои есть.
  function renameImpact(cards, pairs) {
    const codes = new Set((pairs || []).map((p) => codeOfId(p.from)));
    const images = (cards && cards.images) || {};
    let pics = 0;
    codes.forEach((code) => {
      const x = images[code];
      if (x) pics += (x.img ? 1 : 0) + Object.keys(x.skins || {}).length;
    });
    const players = new Set();
    ['owners', 'skinOnly'].forEach((field) => Object.entries((cards && cards[field]) || {}).forEach(([id, list]) => {
      if (Array.isArray(list) && list.some((x) => Array.isArray(x) && codes.has(x[0]))) players.add(id);
    }));
    return { pics, players: players.size };
  }

  // Журнал [{ from, to, at }] → { старый код: новый код }. Цепочка А→Б→В сводится к последнему имени (и промежуточное Б тоже
  // ведёт в В); возврат к прежнему имени снимает запись «А→Б» и оставляет «Б→А»: ключи, уже переехавшие в Б, вернутся.
  function renameMap(entries) {
    const map = {};
    (Array.isArray(entries) ? entries : [])
      .filter((e) => e && typeof e.from === 'string' && typeof e.to === 'string' && e.from && e.to)
      .map((e, i) => ({ e, i }))
      .sort((a, b) => String(a.e.at || '').localeCompare(String(b.e.at || '')) || String(a.e.id || '').localeCompare(String(b.e.id || '')) || a.i - b.i)
      .forEach(({ e }) => {
        const from = codeOfId(e.from);
        const to = codeOfId(e.to);
        if (from === to) return;
        Object.keys(map).forEach((k) => { if (map[k] === from) map[k] = to; });
        map[from] = to;
        Object.keys(map).forEach((k) => { if (map[k] === k) delete map[k]; });
      });
    return map;
  }

  // Применяется только то, что имеет смысл сейчас: новый герой есть в базе, а героя со старым кодом уже нет
  // (иначе запись «А→Б» утащила бы ключи нового героя, которому досталось старое имя).
  function renameAllowed(map, heroes) {
    const codes = new Set((heroes || []).map(heroCode));
    const out = {};
    Object.keys(map && typeof map === 'object' ? map : {}).forEach((from) => {
      const to = map[from];
      if (/^[0-9a-z]{1,8}$/.test(from) && typeof to === 'string' && /^[0-9a-z]{1,8}$/.test(to) && to !== from && codes.has(to) && !codes.has(from)) out[from] = to;
    });
    return out;
  }

  // Новый код по старому коду или полному адресу героя (старые ссылки). '' — переименования не было.
  function renameLookup(map, codeOrId) {
    const text = String(codeOrId || '');
    if (hasOwn(map, text)) return map[text];
    const byId = codeOfId(text);
    return hasOwn(map, byId) ? map[byId] : '';
  }

  // Строка облака Telegram «код, код*, код~, код+…»: старые коды заменяются новыми, повторы убираются.
  function renameText(text, map) {
    let changed = false;
    const parts = String(text || '').split(',').filter(Boolean).map((part) => {
      const m = part.match(/^([0-9a-z]+)([*~]?)(\+?)$/);
      if (!m || !hasOwn(map, m[1])) return part;
      changed = true;
      return `${map[m[1]]}${m[2]}${m[3]}`;
    });
    return { text: changed ? [...new Set(parts)].sort().join(',') : String(text || ''), changed };
  }

  // Разобранные героев автоотметки (код → true/false; «код*» — скин, «код~» — только скин): ключи переезжают, «добавили крутки» не теряется.
  function renameDone(done, map) {
    const next = {};
    const moved = [];
    Object.keys(done || {}).forEach((key) => {
      const m = key.match(/^([0-9a-z]+)([*~]?)$/);
      if (m && hasOwn(map, m[1])) moved.push([`${map[m[1]]}${m[2]}`, !!done[key]]);
      else next[key] = done[key];
    });
    moved.forEach(([key, value]) => { next[key] = key in next ? !!(next[key] || value) : value; });
    return { done: next, changed: moved.length > 0 };
  }

  // Коллекция в браузере (ключи — адреса героев): записи старых героев переезжают к новым. map — после renameAllowed.
  function renameLocal(collection, skinOnly, map, heroes) {
    const byCode = new Map((heroes || []).map((h) => [heroCode(h), heroId(h)]));
    const out = { collection: { ...(collection || {}) }, skinOnly: { ...(skinOnly || {}) }, changed: false };
    Object.keys(collection || {}).forEach((id) => {
      const code = codeOfId(id);
      const to = hasOwn(map, code) ? byCode.get(map[code]) : '';
      if (!to || to === id) return;
      const mine = out.collection[to];
      out.collection[to] = mine ? { ...out.collection[id], ...mine, skin: !!(mine.skin || out.collection[id].skin) } : out.collection[id];
      delete out.collection[id];
      out.changed = true;
    });
    Object.keys(skinOnly || {}).forEach((id) => {
      const code = codeOfId(id);
      const to = hasOwn(map, code) ? byCode.get(map[code]) : '';
      if (!to || to === id) return;
      out.skinOnly[to] = out.skinOnly[id];
      delete out.skinOnly[id];
      out.changed = true;
    });
    return out;
  }

  // Одно значение в облаке Telegram вмещает до 4096 знаков, поэтому длинный текст делится на части.
  function chunkText(text, size) {
    const parts = [];
    for (let i = 0; i < text.length; i += size) parts.push(text.slice(i, i + size));
    return parts;
  }

  // Сколько обычных ударов нужно, чтобы убить соперника.
  // Сколько обычных ударов нужно на цель; с правилами 2 — с бонусом цепочки.
  const hitsToKill = (attacker, target, rules = CURRENT_RULES) => Math.ceil(target.hp / (attacker.bm * chainBonus(attacker, target, rules)));

  // Что изменилось между сезонами. Новые тайтлы идут от самых сильных карт.
  function seasonNews(current, previous) {
    const matches = matchSeason(current, previous);
    const fresh = current.filter((h) => !matches.has(h));
    const skins = current.filter((h) => matches.has(h) && h.skin && !matches.get(h).skin);
    const changed = current.filter((h) => {
      const o = matches.get(h);
      return o && (o.bm !== h.bm || o.hp !== h.hp);
    }).map((hero) => ({ hero, before: matches.get(hero) }));
    const known = new Set(previous.map((h) => normName(h.title || NO_TITLE)));
    const rankIndex = (h) => RANKS.indexOf(h.rank);
    const titleMap = new Map();
    current.forEach((h) => {
      const name = h.title || NO_TITLE;
      if (known.has(normName(name))) return;
      titleMap.set(name, [...(titleMap.get(name) || []), h]);
    });
    const titles = [...titleMap].map(([title, list]) => ({
      title,
      count: list.length,
      bestRank: RANKS[Math.min(...list.map(rankIndex))],
    })).sort((a, b) => (RANKS.indexOf(a.bestRank) - RANKS.indexOf(b.bestRank)) || (b.count - a.count));
    return { matches, fresh, skins, changed, titles };
  }

  // ---------- Рекорды игроков ----------

  const MEDALS = { '🥇': 1, '🥈': 2, '🥉': 3 };

  // Число очков из результата: «14,567,529,636» и «8 700 урона» дают 14567529636 и 8700.
  function recordScore(value) {
    const lead = String(value || '').match(/^[\d\s., ]*\d/);
    if (!lead) return null;
    const digits = lead[0].replace(/[^\d]/g, '');
    return digits ? Number(digits) : null;
  }

  // Аватарки в сообщении бота при копировании превращаются в эмодзи перед ником, их убираем.
  const cleanRecordName = (name) => String(name || '').replace(/^[\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}️‍⃣\s]+/u, '').trim();

  const RECORD_ARROW = /[➢➤→]|\s->\s/;
  // Ветки «┣ ┗ ├» перед номером места в старых итогах бота.
  const TREE = /^[\u2500-\u257F\s]+/;
  const TRAILING_EMOJI = /[\s\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F\u200D]+$/u;
  const DATE_RANGE = /\d{1,2}\.\d{1,2}\s*(?:по|–|—|-)\s*\d{1,2}\.\d{1,2}/i;
  const LINK = /\(\s*https?:\/\/[^)]*\)/g;

  // Ник со ссылкой бота: «Ник (https://t.me/AniMatrixGame_bot?start=user_1706393853)».
  // Из ссылки берётся Telegram ID игрока, сама ссылка из ника убирается.
  function parsePlayerCell(text) {
    const id = String(text || '').match(/start=user_(\d+)/);
    const player = cleanRecordName(String(text || '').replace(LINK, ' ').replace(/[➢➤→]\s*$/, '').replace(/\s+/g, ' '));
    return { player, tgId: id ? id[1] : null };
  }

  // Строки результатов: «1. Ник ➤ 14,567», «1. Ник — 12 345», «🥇 Ник: 900», «Ник 500».
  // Без номера место берётся по порядку строк, одинаковый номер значит общее место.
  function parseRecordLines(text) {
    let order = 0;
    return String(text || '').split(/\r?\n/).map((raw) => raw.trim()).filter(Boolean).map((line) => {
      order += 1;
      let rest = line.replace(TREE, '');
      let place = null;
      const medal = Object.keys(MEDALS).find((m) => rest.startsWith(m));
      if (medal) { place = MEDALS[medal]; rest = rest.slice(medal.length).trim(); }
      const numbered = rest.match(/^#?(\d{1,4})\s*[.)\]:-]?\s+(.+)$/);
      if (numbered) { place = place || Number(numbered[1]); rest = numbered[2]; }
      let player = rest;
      let value = '';
      // Ссылки в нике убираются до деления строки: в них есть двоеточие.
      const links = [];
      const masked = rest.replace(LINK, (m) => { links.push(m); return `\u0000${links.length - 1}\u0000`; });
      const unmask = (part) => part.replace(/\u0000(\d+)\u0000/g, (_, i) => links[Number(i)]);
      const split = masked.split(/\s*[➢➤→]\s*|\s->\s|\t|\s+[—–-]\s+|\s*\|\s*|:\s+/);
      if (split.length > 1) {
        player = unmask(split[0]);
        value = unmask(split.slice(1).join(' — '));
      } else {
        const tail = masked.match(/^(.+?)\s+(\d[\d\s.,]*(?:\s*\S+)?)$/);
        if (tail) { player = unmask(tail[1]); value = unmask(tail[2]); }
      }
      value = value.replace(TRAILING_EMOJI, '').trim();
      return { place: place || order, ...parsePlayerCell(player), value, score: recordScore(value) };
    }).filter((row) => row.player);
  }

  const MONTHS = ['январ', 'феврал', 'мар', 'апрел', 'ма', 'июн', 'июл', 'август', 'сентябр', 'октябр', 'ноябр', 'декабр'];

  // Последний день периода «13–19 октября» или «28 октября – 3 ноября». Год берётся такой,
  // чтобы дата не оказалась больше чем на неделю в будущем.
  function periodEnd(period, now) {
    const text = String(period || '').toLowerCase();
    // Числовой вид «С 01.02 по 07.02»: берётся последняя дата.
    const numeric = [...text.matchAll(/(\d{1,2})\.(\d{1,2})(?!\d)/g)];
    const parts = [...text.matchAll(/(\d{1,2})\s*([а-яё]+)?/g)];
    if (!parts.length) return '';
    let day = Number(parts[parts.length - 1][1]);
    const word = [...parts].reverse().map((p) => p[2]).find(Boolean);
    let month = word ? MONTHS.findIndex((m) => word.startsWith(m)) : -1;
    if (numeric.length) {
      day = Number(numeric[numeric.length - 1][1]);
      month = Number(numeric[numeric.length - 1][2]) - 1;
    }
    if (month < 0 || day < 1 || day > 31) return '';
    const today = now || new Date();
    let year = today.getFullYear();
    if (new Date(year, month, day) - today > 7 * 86400000) year -= 1;
    return `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }

  // Сообщение бота с местами ивента. Название берётся из «Итоги прошлого события ➢ Аркейн»
  // или из первой строки «Аркейн | …», период из строки «Период». Номер группы не нужен:
  // группы каждую неделю собираются заново.
  function parseEventMessage(text, now) {
    const src = String(text || '');
    const lines = src.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    // Строка места: номер, ник и очки после стрелки, двоеточия или тире.
    const isRow = (line) => {
      const bare = line.replace(TREE, '').replace(LINK, ' ');
      return /^\d{1,3}\s*[.)]\s*\S/.test(bare) && (RECORD_ARROW.test(bare) || /:\s*\d/.test(bare) || /\s[—–-]\s*\d/.test(bare));
    };
    const rowLines = lines.filter(isRow);
    let event = '';
    const total = src.match(/Итоги[^\n➢➤]*[➢➤]\s*([^\n|]+)/);
    if (total) event = total[1];
    else if (rowLines.length && lines.length && !isRow(lines[0]) && /\||:\s/.test(lines[0])) event = lines[0].replace(LINK, ' ').split(/\s*\|\s*|:\s+|,\s+/)[0];
    const periodLine = lines.map(cleanRecordName).find((line) => /^период/i.test(line) || DATE_RANGE.test(line));
    const period = periodLine ? periodLine.replace(/^период\s*[:➢➤]?\s*/i, '').replace(LINK, '').replace(/^с\s+/i, '').trim() : '';
    return {
      event: cleanRecordName(event),
      period,
      endDate: periodEnd(period, now),
      rows: parseRecordLines(rowLines.length ? rowLines.join('\n') : src),
    };
  }

  // Ивенты бота, по которым ведутся топы. Эмодзи как в списке «Все ивенты» бота;
  // единица показывается рядом с результатом: очки, алмазы или урон.
  const RECORD_UNITS = {
    points: { icon: '🎲', label: 'Очки' },
    diamonds: { icon: '💎', label: 'Алмазы' },
    damage: { icon: '💥', label: 'Урон' },
  };
  const RECORD_EVENTS = [
    { name: 'Аркейн', emoji: '🪢', unit: 'damage' },
    { name: 'Эпоха Низших', emoji: '📗', unit: 'points' },
    { name: 'Рекрут-Фест', emoji: '🥡', unit: 'points' },
    { name: 'Престиж Капитала', emoji: '💎', unit: 'diamonds' },
    { name: 'Дневной вызов', emoji: '📜', unit: 'points' },
    { name: 'Эволюция героя', emoji: '✨', unit: 'points' },
    { name: 'Героический Штурм', emoji: '🩸', unit: 'damage' },
    { name: 'Марафон свершений', emoji: '🥏', unit: 'points' },
    { name: 'Битва отрядов', emoji: '🔰', unit: 'points' },
  ];

  // Сведения об ивенте по названию; у своих ивентов без эмодзи результат в очках.
  function recordEventInfo(title) {
    const key = normName(cleanRecordName(title));
    const known = RECORD_EVENTS.find((ev) => normName(ev.name) === key);
    const base = known || { name: cleanRecordName(title), emoji: '', unit: 'points' };
    return { ...base, unitInfo: RECORD_UNITS[base.unit] || RECORD_UNITS.points, known: !!known };
  }

  // Ивент из списка, упомянутый в тексте итогов. Длинные названия проверяются первыми,
  // чтобы короткое не перехватило совпадение.
  function detectRecordEvent(text) {
    const hay = normName(text);
    const found = [...RECORD_EVENTS].sort((a, b) => b.name.length - a.name.length).find((ev) => hay.includes(normName(ev.name)));
    return found ? found.name : '';
  }

  // Игрок узнаётся по Telegram ID из ссылки бота, а без ссылки по нику — точно, с регистром: «Inslide» и «inslide» — разные люди.
  const recordPlayerKey = (row) => (row.tgId ? `id:${row.tgId}` : `n:${String(row.player || '').trim()}`);
  const recordEventKey = (title) => normName(cleanRecordName(title));

  // Рекорды за всё время: по каждому ивенту лучший результат каждого игрока, сильнейшие сверху.
  function recordLeaders(events) {
    const groups = new Map();
    events.forEach((ev) => {
      const key = recordEventKey(ev.title);
      if (!key) return;
      const group = groups.get(key) || { key, title: cleanRecordName(ev.title), weeks: 0, lastDate: '', best: new Map() };
      group.weeks += 1;
      if (String(ev.date || '') >= group.lastDate) { group.lastDate = String(ev.date || ''); group.title = cleanRecordName(ev.title); }
      (ev.rows || []).forEach((row) => {
        const score = row.score === null || row.score === undefined ? recordScore(row.value) : row.score;
        if (score === null) return;
        const who = recordPlayerKey(row);
        const current = group.best.get(who);
        if (!current || score > current.score) {
          group.best.set(who, { key: who, player: row.player, tgId: row.tgId || null, score, value: row.value, date: ev.date || '' });
        }
      });
      groups.set(key, group);
    });
    return [...groups.values()].map((g) => ({
      key: g.key,
      title: g.title,
      weeks: g.weeks,
      lastDate: g.lastDate,
      // Одинаковые очки делят место.
      players: [...g.best.values()].sort((a, b) => b.score - a.score)
        .map((p, i, list) => ({ ...p, place: list.findIndex((x) => x.score === p.score) + 1 })),
    })).sort((a, b) => b.lastDate.localeCompare(a.lastDate) || a.title.localeCompare(b.title, 'ru'));
  }

  // Профиль игрока: все его недели и лучший результат в каждом ивенте с местом за всё время.
  function playerRecords(events, playerKey) {
    const weeks = [];
    let name = '';
    let tgId = null;
    let lastDate = '';
    events.forEach((ev) => (ev.rows || []).forEach((row) => {
      if (recordPlayerKey(row) !== playerKey) return;
      weeks.push({ event: cleanRecordName(ev.title), eventId: ev.id, date: ev.date || '', place: row.place, value: row.value });
      if (String(ev.date || '') >= lastDate) { lastDate = String(ev.date || ''); name = row.player; }
      tgId = tgId || row.tgId || null;
    }));
    const best = recordLeaders(events).map((l) => {
      const rank = l.players.findIndex((p) => p.key === playerKey);
      return rank < 0 ? null : { event: l.title, rank: l.players[rank].place, of: l.players.length, ...l.players[rank] };
    }).filter(Boolean);
    weeks.sort((a, b) => b.date.localeCompare(a.date));
    return { key: playerKey, name, tgId, weeks, best };
  }

  // Свежие события сверху; без даты в конце.
  function sortRecordEvents(events) {
    return [...events].sort((a, b) => String(b.date || '').localeCompare(String(a.date || ''))
      || String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  }

  // ---------- Игроки: профили по рекордам и конкурсам ----------
  // Ключ игрока как у рекордов: id:<Telegram ID> или n:<ник> (рекорды без ID). Ник с ID и такой же ник без ID — разные игроки.

  const unixIso = (unix) => (unix ? new Date(unix * 1000).toISOString() : '');
  const contestAt = (c) => unixIso(c.endedAt || c.startedAt);

  // Чья легендарка: у новых итогов в записи есть id, у старых — по имени, если в конкурсе ровно один игрок с таким именем.
  function legendOwnerId(players, entry) {
    if (entry && entry.id) return String(entry.id);
    const same = (players || []).filter((p) => normName(p.name) === normName(entry && entry.player));
    return same.length === 1 ? String(same[0].id) : '';
  }

  // Ники в игре из nicks.json (пишет бот, tickets/game-nicks.md) → Map(ID → { nick, past: [{ nick, last }] }).
  // Нет файла — пустая карта. Один текущий ник у двух ID (ошибка разбора) — у обоих ника нет: показывается имя Telegram.
  function gameNickMap(data) {
    const map = new Map();
    const src = (data && data.nicks && typeof data.nicks === 'object') ? data.nicks : {};
    const ok = (x) => x && typeof x.nick === 'string' && x.nick.trim();
    const count = new Map();
    Object.entries(src).forEach(([id, x]) => { if (/^\d+$/.test(id) && ok(x)) count.set(x.nick, (count.get(x.nick) || 0) + 1); });
    Object.entries(src).forEach(([id, x]) => {
      if (!/^\d+$/.test(id) || !ok(x) || count.get(x.nick) > 1) return;
      const past = (Array.isArray(x.past) ? x.past : []).filter((y) => ok(y) && y.nick !== x.nick).slice(0, 10)
        .map((y) => ({ nick: y.nick, last: String(y.last || '') }));
      map.set(id, { nick: x.nick, past });
    });
    return map;
  }

  // ---------- Аватары-заготовки и настройки профиля (tickets/profile-settings.md) ----------
  // Свои эмблемы, рисуются кодом: 12 рисунков, у каждого 3 цвета из 7 (36 вариантов), код «a<рисунок>-<цвет>» (a01-1 … a12-2).
  // F — цвет рисунка, D — тёмный край фона (прорези). Без id внутри SVG: одинаковых аватаров на странице много.
  const AVATAR_FIGS = [
    // 01 Кицунэ
    (F, D) => `<path fill="${F}" d="M13 13 L27 24 H37 L51 13 L49 33 Q47 46 32 53 Q17 46 15 33 Z"/><path fill="${D}" d="M17 19 L24 25 L18 30 Z M47 19 L40 25 L46 30 Z M21 35 Q25 33 29 37 Q25 39 21 35 Z M43 35 Q39 33 35 37 Q39 39 43 35 Z M32 26 Q34.5 29 32 33 Q29.5 29 32 26 Z M26.5 27.5 Q28 29.5 27 31 Q25.5 29.5 26.5 27.5 Z M37.5 27.5 Q36 29.5 37 31 Q38.5 29.5 37.5 27.5 Z"/><circle fill="${D}" cx="32" cy="46" r="2.6"/>`,
    // 02 Кошка
    (F, D) => `<path fill="${F}" d="M14 50 Q11 34 18 26 L16 11 L28 20 Q32 19 36 20 L48 11 L46 26 Q53 34 50 50 Q32 58 14 50 Z"/><path fill="${D}" d="M19 16 L20 24 L25 20 Z M45 16 L44 24 L39 20 Z M29 41 H35 L32 44.5 Z"/><circle fill="${D}" cx="24" cy="35" r="4.4"/><circle fill="${D}" cx="40" cy="35" r="4.4"/><circle fill="${F}" cx="25.6" cy="33.4" r="1.5"/><circle fill="${F}" cx="41.6" cy="33.4" r="1.5"/><path fill="none" stroke="${D}" stroke-width="1.6" stroke-linecap="round" d="M27 46.5 Q32 49.5 37 46.5"/>`,
    // 03 Они
    (F, D) => `<path fill="${F}" d="M19 22 L13 7 L27 18 Q32 16.5 37 18 L51 7 L45 22 Q49 30 47 42 Q44 54 32 56 Q20 54 17 42 Q15 30 19 22 Z"/><path fill="${D}" d="M20 28 L30 32 L28 36 L21 34 Z M44 28 L34 32 L36 36 L43 34 Z M22 42 Q32 39 42 42 L39 49 Q32 51 25 49 Z"/><path fill="${F}" d="M25.5 41.2 L28 46 L30 40.4 Z M38.5 41.2 L36 46 L34 40.4 Z"/>`,
    // 04 Катана
    (F, D) => `<g transform="rotate(45 32 32)"><path fill="${F}" d="M29.6 38 V12 Q30 6 34.6 3 V38 Z"/><path fill="${D}" d="M32.6 36 V9 L33.6 7.6 V36 Z" opacity=".55"/><ellipse fill="${F}" cx="32" cy="40.5" rx="8.5" ry="2.8"/><rect fill="${F}" x="29.3" y="43" width="5.4" height="17" rx="1.6"/><path fill="${D}" d="M32 45 L34 47.5 L32 50 L30 47.5 Z M32 51.5 L34 54 L32 56.5 L30 54 Z"/></g>`,
    // 05 Сакура
    (F, D) => `${[0, 72, 144, 216, 288].map((a) => `<path fill="${F}" transform="rotate(${a} 32 32)" d="M32 31 C23 25 23 13 28.5 9 L32 12.5 L35.5 9 C41 13 41 25 32 31 Z"/>`).join('')}<circle fill="${D}" cx="32" cy="32" r="5"/><circle fill="${F}" cx="32" cy="32" r="2"/>`,
    // 06 Луна
    (F, D) => `<path fill="${F}" d="M26.2 15.2 A19 19 0 1 0 47.3 39 A16 16 0 0 1 26.2 15.2 Z"/><path fill="${F}" d="M44 10 L45.6 14.4 L50 16 L45.6 17.6 L44 22 L42.4 17.6 L38 16 L42.4 14.4 Z"/><circle fill="${F}" cx="52" cy="26" r="1.8"/>`,
    // 07 Кристалл
    (F, D) => `<path fill="${F}" d="M22 10 H42 L52 23 L32 56 L12 23 Z"/><path fill="none" stroke="${D}" stroke-width="2.2" stroke-linejoin="round" d="M12 23 H52 M22 10 L27 23 L32 56 L37 23 L42 10"/>`,
    // 08 Дракон
    (F, D) => `<path fill="${F}" d="M9 55 L13 40 Q15 31 22 27 L9 16 L25 22 L17 7 L31 20 Q40 19 46 24 L57 26 Q59 30 56 33 L45 34 L53 38 Q52 42 47 43 L37 41 Q32 47 29 56 Z"/><path fill="${F}" d="M13 40 L6 39 L13.5 35 L7.5 31 L16 30.5 Z"/><path fill="${D}" d="M33 26 Q38 24 41 27 Q37 30 33 26 Z M51.5 27.6 L54.5 28.4 L53 30.2 Z M45 34 L36 35.5 L45.5 36.5 Z"/><path fill="none" stroke="${D}" stroke-width="1.8" stroke-linecap="round" d="M22 33 Q26 37 23 43 M27 31 Q31 35 29 40"/>`,
    // 09 Пламя
    (F, D) => `<path fill="${F}" d="M33 5 C37 15 49 22 47 38 C46 50 39 57 32 57 C24 57 17 50 17 40 C17 31 23 27 25 18 C29 22 30 27 29.5 31 C34 25 35 15 33 5 Z"/><path fill="${D}" d="M33 32 C37 38 40 43 38 48 C37 51.5 34.5 53 32 53 C28.5 53 26 50.5 26 47 C26 42 31 39 33 32 Z"/>`,
    // 10 Звезда
    (F, D) => `<path fill="${F}" d="M32 8 L38.2 23.8 L55 24.6 L42 35.2 L46.4 51.6 L32 42.4 L17.6 51.6 L22 35.2 L9 24.6 L25.8 23.8 Z"/><path fill="${D}" transform="matrix(.62 0 0 .62 12.2 12.8)" d="M32 21 L35 29 L43.5 29.4 L36.9 34.7 L39.1 43 L32 38.3 L24.9 43 L27.1 34.7 L20.5 29.4 L29 29 Z"/>`,
    // 11 Корона
    (F, D) => `<path fill="${F}" d="M13 44 L10 20 L22 31 L32 13 L42 31 L54 20 L51 44 Z"/><rect fill="${F}" x="13" y="46.5" width="38" height="7" rx="2"/><circle fill="${F}" cx="10" cy="18" r="3"/><circle fill="${F}" cx="32" cy="11" r="3"/><circle fill="${F}" cx="54" cy="18" r="3"/><circle fill="${D}" cx="32" cy="36" r="3.6"/><circle fill="${D}" cx="21" cy="50" r="1.8"/><circle fill="${D}" cx="32" cy="50" r="1.8"/><circle fill="${D}" cx="43" cy="50" r="1.8"/>`,
    // 12 Призрак
    (F, D) => `<path fill="${F}" d="M17 55 V30 C17 17 24 10 32 10 C40 10 47 17 47 30 V55 L42 50.5 L37 55 L32 50.5 L27 55 L22 50.5 Z"/><ellipse fill="${D}" cx="26" cy="29" rx="3.2" ry="4.4"/><ellipse fill="${D}" cx="38" cy="29" rx="3.2" ry="4.4"/><ellipse fill="${D}" cx="32" cy="40" rx="3.4" ry="4"/>`
  ];
  const AVATAR_FIG_NAMES = ['Кицунэ', 'Кошка', 'Они', 'Катана', 'Сакура', 'Луна', 'Кристалл', 'Дракон', 'Пламя', 'Звезда', 'Корона', 'Призрак'];
  // Фон — градиент от светлого к тёмному (края глубокие, чтобы рисунок читался); рисунок — светлый тон в пару к фону
  // (дополнительный цвет или классическая пара: багрянец — шампань, тёмный — золото).
  const AVATAR_COLORS = [
    { name: 'Фуксия', from: '#ff5aa5', to: '#a3125f', fg: '#a8f7de' },
    { name: 'Кобальт', from: '#3d5cf5', to: '#111866', fg: '#a9dcff' },
    { name: 'Изумруд', from: '#2cc08c', to: '#074a37', fg: '#ffc4d8' },
    { name: 'Медь', from: '#d9814f', to: '#7a2c12', fg: '#aeeef0' },
    { name: 'Аметист', from: '#b65cff', to: '#47118a', fg: '#c6ffb0' },
    { name: 'Багрянец', from: '#ef4a5c', to: '#700a22', fg: '#ffe2a6' },
    { name: 'Золото', from: '#3b4058', to: '#11131d', fg: '#f3c66b' },
  ];
  // У каждого рисунка — 3 лучших цвета (номера AVATAR_COLORS), первый — основной. Другие сочетания не принимаются.
  const AVATAR_FIG_COLORS = [
    [1, 3, 6], [1, 3, 6], [1, 3, 6], // кицунэ, кошка, они
    [6, 2, 7], [6, 2, 7], // катана, сакура
    [2, 5, 7], [2, 5, 7], // луна, кристалл
    [4, 3, 6], [4, 3, 6], // дракон, пламя
    [7, 5, 2], [7, 5, 2], [5, 7, 2], // звезда, корона, призрак
  ];

  const avatarCode = (fig, color) => `a${String(fig).padStart(2, '0')}-${color}`;
  // «a07-3» → { fig: 7, color: 3 }; чужое — null.
  function parseAvatarCode(code) {
    const m = String(code || '').match(/^a(\d{2})-(\d)$/);
    if (!m) return null;
    const fig = Number(m[1]);
    const color = Number(m[2]);
    return fig >= 1 && fig <= AVATAR_FIGS.length && AVATAR_FIG_COLORS[fig - 1].includes(color) ? { fig, color } : null;
  }
  // Заготовка по Telegram ID (или по нику у игрока без ID): у одного игрока всегда одна и та же.
  function avatarSeedCode(seed) {
    let h = 0x811c9dc5; // FNV-1a
    const s = String(seed || '');
    for (let i = 0; i < s.length; i += 1) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    const fig = h % AVATAR_FIGS.length;
    const colors = AVATAR_FIG_COLORS[fig];
    return avatarCode(fig + 1, colors[Math.floor(h / AVATAR_FIGS.length) % colors.length]);
  }
  // Рисунок заготовки: фон (для style) и SVG. Неверный код — null.
  function avatarPreset(code) {
    const a = parseAvatarCode(code);
    if (!a) return null;
    const c = AVATAR_COLORS[a.color - 1];
    return {
      background: `linear-gradient(135deg, ${c.from}, ${c.to})`,
      svg: `<svg viewBox="0 0 64 64" aria-hidden="true">${AVATAR_FIGS[a.fig - 1](c.fg, c.to)}</svg>`,
      name: `${AVATAR_FIG_NAMES[a.fig - 1]}, ${c.name.toLowerCase()}`,
    };
  }

  // ---------- Визитка игрока (tickets/profile-summary.md) ----------
  const TILE_MAX = 6;
  const TILE_LABELS = { pu: '🎰 Круток', lk: '🍀 Удача', sx: '🌟 SSS / SS', co: '🃏 Коллекция', sk: '🎭 Скинов', bc: '🏆 Место в конкурсе', br: '📜 Место в рекордах', cn: '🎲 Конкурсов', fv: '⭐ Любимчик', ar: '🖼 Добавил артов', ti: '📚 Тайтлов собрано' };
  const TILE_CODES = Object.keys(TILE_LABELS);
  // По умолчанию: на месте группы — первая плитка, у которой есть данные (лучшее место: конкурс, иначе рекорды; любимчик, иначе арты).
  const TILE_DEFAULT = [['pu'], ['lk'], ['sx'], ['co'], ['bc', 'br'], ['fv', 'ar']];
  // Коды плиток из строки «pu,lk» или списка: только известные, без повторов, не больше шести.
  function parseTiles(v) {
    const out = [];
    (Array.isArray(v) ? v : String(v || '').split(',')).forEach((c) => {
      const code = String(c).trim();
      if (TILE_CODES.includes(code) && !out.includes(code) && out.length < TILE_MAX) out.push(code);
    });
    return out;
  }
  const spaced = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  // Плитки, для которых у игрока есть данные: код → { code, label, value, note, tone, anchor }.
  // ctx: pp — игрок в pull-stats, luckMin, own — { cards, skins }, totalCards, t — p.tiles профиля, art — cardCredits, favorite — { text, tone, ... } или null
  // (любимая карта: heroId, rank, skin, anchor — tickets/fav-cards.md),
  // titles — titleSummary (плитка «Тайтлов собрано»).
  function tileData(ctx) {
    const { pp, own, t, art, favorite, titles } = ctx || {};
    const out = {};
    const put = (code, value, note = '', tone = '', anchor = '', extra = null) => { out[code] = { code, label: TILE_LABELS[code], value, note, tone, anchor, ...(extra || {}) }; };
    if (pp && pp.pulls > 0) {
      put('pu', spaced(pp.pulls), '', '', 'profPulls');
      const luck = pullLuck(pp, ctx.luckMin || 50);
      if (luck.value == null) put('lk', '—', `от ${ctx.luckMin || 50} круток`, '', 'profPulls');
      else {
        // Процент — среди игроков из pull-stats (ctx.pulls); сравнить не с кем — множитель, как раньше.
        const diff = Math.round((luck.value - 1) * 100);
        const tone = diff > 0 ? 'good' : diff < 0 ? 'bad' : '';
        const pct = luckPercentile(ctx.pulls && ctx.pulls.players, pp, ctx.luckMin || 50);
        if (pct == null) put('lk', luck.num, luck.note, tone, 'profPulls');
        else put('lk', luckPctText(pct), `удачливее ${luckPctText(pct)} игроков · ${luck.num}`, tone, 'profPulls');
      }
      put('sx', `${spaced(pp.sss || 0)} / ${spaced(pp.ss || 0)}`, '', '', 'profPulls');
    }
    if (own && own.cards > 0) put('co', spaced(own.cards), [ctx.totalCards ? `из ${spaced(ctx.totalCards)}` : '', own.skins ? `скинов ${spaced(own.skins)}` : ''].filter(Boolean).join(' · '), '', 'profTiles');
    // «Только скин» — тоже скин (tickets/skin-only.md), даже когда карт у игрока нет.
    if (own && own.skins > 0) put('sk', spaced(own.skins), '', '', 'profTiles');
    if (t) {
      if (t.contests > 0) put('cn', spaced(t.contests), '', '', 'profContests');
      if (t.bestPlace) put('bc', `№${t.bestPlace}`, '', '', 'profContests');
      if (t.recordBest) put('br', `№${t.recordBest}`, '', '', 'profRecords');
    }
    if (favorite && favorite.text) put('fv', favorite.text, favorite.note || '', favorite.tone || '', favorite.anchor || 'profPulls', favorite.heroId ? { rank: favorite.rank || '', heroId: favorite.heroId, skin: !!favorite.skin, skinName: favorite.skinName || '' } : null);
    if (art && art.total > 0) put('ar', spaced(art.total), art.split ? art.text : '', '', 'profTiles');
    if (titles && titles.started > 0) put('ti', spaced(titles.full), `из ${spaced(titles.total)}`, '', 'profTitles');
    return out;
  }
  // Плитки визитки: выбранные игроком, у кого нет данных — пропускаются, место занимает следующая по умолчанию.
  // Выбрано N — показано N (но не больше шести); не выбрано ничего — шесть по умолчанию.
  function profileTiles(ctx, chosen) {
    const data = tileData(ctx);
    const picked = parseTiles(chosen);
    const want = picked.length || TILE_MAX;
    const out = [];
    const add = (code) => { if (out.length < want && data[code] && !out.some((x) => x.code === code)) out.push(data[code]); };
    picked.forEach(add);
    TILE_DEFAULT.forEach((group) => { const code = group.find((c) => data[c] && !out.some((x) => x.code === c)); if (code) add(code); });
    return out;
  }


  // ---------- Значки профиля (tickets/profile-badges.md) ----------
  // Только из данных сайта. ctx: contests — завершённые конкурсы игрока (playerProfile().contests: name, place, endedAt),
  // titleList — titleProgress, own — { cards, sss }, pp — игрок в pull-stats, pulls — весь pull-stats, luckMin.
  // → [{ code, icon, label, count, tip, tone }]; нет данных — [].
  const BADGE_CARDS = [1000, 500];
  const BADGE_SSS = 10;
  const BADGE_PULLS = 1000;
  const BADGE_LUCK = 90; // «Счастливчик» — верхние 10 %: удачливее 90 % игроков и больше
  const badgeDate = (unix) => {
    if (!unix) return '';
    const d = new Date(unix * 1000 + 3 * 3600 * 1000); // дата по МСК
    return `${String(d.getUTCDate()).padStart(2, '0')}.${String(d.getUTCMonth() + 1).padStart(2, '0')}.${d.getUTCFullYear()}`;
  };
  function profileBadges(ctx) {
    const { contests, titleList, own, pp, pulls } = ctx || {};
    const out = [];
    const add = (code, icon, label, count, tip, tone = '') => out.push({ code, icon, label, count, tip, tone });
    const list = Array.isArray(contests) ? contests : [];
    const when = (c) => badgeDate(c.endedAt || c.startedAt);
    const wins = list.filter((c) => c.place === 1);
    if (wins.length) add('win', '👑', 'Победитель', wins.length, `1-е место в конкурсе: ${wins.map((c) => `${c.name}${when(c) ? ` (${when(c)})` : ''}`).join(', ')}`, 'gold');
    const pods = list.filter((c) => c.place === 2 || c.place === 3);
    if (pods.length) add('podium', '🥉', 'Призёр', pods.length, `2–3 место в конкурсе: ${pods.map((c) => `${c.name} (${[`${c.place}-е`, when(c)].filter(Boolean).join(', ')})`).join(', ')}`, 'bronze');
    // Законченные сезоны (season.json → archive): 1-е место топа и 1-е место антитопа; идущий сезон значков не даёт.
    const done = Array.isArray(ctx && ctx.seasons) && ctx && ctx.playerId ? ctx.seasons : [];
    const first = (rows) => (Array.isArray(rows) ? rows : []).some((r) => r && r.place === 1 && String(r.id) === String(ctx.playerId));
    const champs = done.filter((z) => first(z && z.table)).map((z) => z.name);
    if (champs.length) add('champ', '🍀', 'Чемпион сезона', champs.length, `1-е место в топе сезона: ${champs.join(', ')}`, 'gold');
    const antis = done.filter((z) => first(z && z.antitop && z.antitop.table)).map((z) => z.name);
    if (antis.length) add('anti', '💀', 'Антилидер сезона', antis.length, `1-е место в антитопе сезона: ${antis.join(', ')}`);
    const full = (titleList || []).filter((t) => t && t.done).map((t) => t.title);
    if (full.length) add('title', '📚', 'Тайтл целиком', full.length, `Собран целиком: ${full.join(', ')}`);
    const cards = (own && own.cards) || 0;
    const step = BADGE_CARDS.find((n) => cards >= n);
    if (step) add('cards', '🃏', `${step} карт`, 1, `Карт в коллекции: ${spaced(cards)}`);
    const sss = (own && own.sss) || 0;
    if (sss >= BADGE_SSS) add('sss', '🌟', `${BADGE_SSS} SSS`, 1, `SSS в коллекции: ${spaced(sss)}`);
    if (pp && pp.pulls >= BADGE_PULLS) add('pulls', '🎰', `${BADGE_PULLS} круток`, 1, `Круток: ${spaced(pp.pulls)}`);
    const pct = pp ? luckPercentile(pulls && pulls.players, pp, (ctx && ctx.luckMin) || 50) : null;
    if (pct != null && pct >= BADGE_LUCK) add('luck', '🍀', 'Счастливчик', 1, `Удачливее, чем ${luckPctText(pct)} игроков`);
    return out;
  }

  // ---------- Любимые карты (tickets/fav-cards.md) ----------
  // До FAV_MAX карт или скинов, только подтверждённые ботом (cards.json → owners). Хранение: «код,кодS» (S в конце — скин;
  // коды героев — строчные, поэтому S не путается с кодом). В ссылку для бота: «fav_код-кодS», пусто — «fav_none».
  const FAV_MAX = 6;
  const FAV_TOKEN = /^([0-9a-z]{1,7})(S?)$/;
  // Из строки «a,bS» или списка: только верные записи, без повторов, не больше max → [{ code, skin }].
  function parseFav(v, max = FAV_MAX) {
    const out = [];
    (Array.isArray(v) ? v : String(v || '').split(',')).forEach((t) => {
      const item = t && typeof t === 'object' ? `${t.code}${t.skin ? 'S' : ''}` : String(t).trim();
      const m = item.match(FAV_TOKEN);
      if (m && !out.some((x) => x.code === m[1] && x.skin === !!m[2]) && out.length < max) out.push({ code: m[1], skin: !!m[2] });
    });
    return out;
  }
  const favString = (list) => parseFav(list).map((x) => `${x.code}${x.skin ? 'S' : ''}`).join(',');
  const favStartCode = (list) => { const t = favString(list).replace(/,/g, '-'); return t ? `fav_${t}` : 'fav_none'; };
  // Разбор /start fav_…: список (до 24 записей — дальше бот режет по подтверждённым) или null, если код не наш или испорчен.
  function parseFavCode(code) {
    const t = String(code || '');
    if (t.length > 64 || !/^[A-Za-z0-9_-]+$/.test(t) || !t.startsWith('fav_')) return null;
    const body = t.slice(4);
    if (body === 'none') return [];
    const tokens = body.split('-');
    if (tokens.some((x) => !FAV_TOKEN.test(x))) return null;
    return parseFav(tokens, 24);
  }
  // Подтверждено ли: owned — [[код, скин или '', уровень]] (cards.json → owners). Карта — есть запись героя; скин — запись со скином.
  // only — «только скин» ([[код, скин]], cards.json → skinOnly): скин принимается и без героя; карта — нет (tickets/skin-only.md).
  const favOwned = (owned, item, only) => (owned || []).some((x) => x && x[0] === item.code && (!item.skin || !!x[1]))
    || (!!item.skin && (only || []).some((x) => x && x[0] === item.code));
  // → { ok: подтверждённые (до шести, порядок сохранён), skipped: не подтверждено, cut: подтверждено, но сверх шести }
  function favConfirm(owned, list, only) {
    const ok = [];
    let skipped = 0;
    let cut = 0;
    (list || []).forEach((item) => {
      if (!favOwned(owned, item, only)) { skipped += 1; return; }
      if (ok.length >= FAV_MAX) { cut += 1; return; }
      ok.push(item);
    });
    return { ok, skipped, cut };
  }
  // Имя героя для плитки «Любимчик» (tickets/fav-tile-name.md): «Йор (Изверг Войны)» → { main: 'Йор', sub: 'Изверг Войны' }.
  function heroNameParts(name) {
    const s = String(name || '').trim();
    const m = /^([^()]*[^\s()])\s*\(([^()]+)\)$/.exec(s);
    return m ? { main: m[1], sub: m[2].trim() } : { main: s, sub: '' };
  }
  // Какой скин героя есть у игрока (tickets/fav-fan.md): в любимых хранится только «кодS», без имени скина.
  // Первый из его owners (там по имени), иначе «только скин»; нет — ''.
  function ownSkinName(owned, only, code) {
    const x = (owned || []).find((o) => o[0] === code && o[1]) || (only || []).find((o) => o[0] === code && o[1]);
    return x ? String(x[1]) : '';
  }
  // Уровень героя у игрока: запись этой версии (карта — без скина, скин — с ним), иначе наибольший по герою; нет — 0.
  function ownLevel(owned, code, skinName) {
    const mine = (owned || []).filter((o) => o[0] === code);
    const exact = mine.find((o) => String(o[1] || '') === skinName);
    return Number(exact && exact[2]) || mine.reduce((m, o) => Math.max(m, Number(o[2]) || 0), 0);
  }
  // Картинка именно этого скина; у скина нет картинки — null (не первый попавшийся скин героя).
  const skinPicOf = (pics, skinName) => (skinName ? (pics || []).find((x) => x.skin === skinName) || null : null);
  // Веер любимых (tickets/fav-fan.md): место карты i, когда в центре at, из n — по кругу; 0 — центр, минус — слева, плюс — справа.
  // При чётном n дальняя карта (n/2) — справа.
  function fanOffset(i, at, n) {
    if (!(n > 0)) return 0;
    const d = (((i - at) % n) + n) % n;
    return d > n / 2 ? d - n : d;
  }
  // Любимые карты игрока для показа: только подтверждённые в cards.json и герои, которые есть в базе
  // → [{ hero, code, skin, skinName (скин игрока, у карты ''), level (0 — неизвестен), only? }].
  function favCards(heroes, cardsData, id, fav) {
    const byCode = new Map((heroes || []).map((h) => [heroCode(h), h]));
    const owned = cardOwned(cardsData, id);
    const only = cardSkinOnly(cardsData, id);
    return parseFav(fav).filter((x) => favOwned(owned, x, only) && byCode.has(x.code)).map((x) => {
      const skinName = x.skin ? ownSkinName(owned, only, x.code) : '';
      return { hero: byCode.get(x.code), code: x.code, skin: x.skin, skinName, level: ownLevel(owned, x.code, skinName), ...(x.skin && !owned.some((o) => o[0] === x.code) ? { only: true } : {}) };
    });
  }
  // Что игрок может выбрать: его подтверждённые карты и (если бот видел скин) скины; query — по имени, рангу, тайтлу (без регистра);
  // exclude — уже выбранные (строки «код» / «кодS»). → [{ hero, code, skin, token }], по имени, у героя сначала карта, потом скин.
  function favCandidates(heroes, cardsData, id, query, exclude) {
    const q = normName(query || '');
    const byCode = new Map((heroes || []).map((h) => [heroCode(h), h]));
    const have = new Map(); // код → { skin: есть ли скин }
    cardOwned(cardsData, id).forEach((x) => { const e = have.get(x[0]) || { skin: false }; if (x[1]) e.skin = true; have.set(x[0], e); });
    // «Только скин» — героя нет: в выборе только скин (only: true), карты героя нет.
    const onlyCodes = new Set(cardSkinOnly(cardsData, id).map((x) => x[0]));
    const skip = new Set(exclude || []);
    const out = [];
    have.forEach((e, code) => {
      const hero = byCode.get(code);
      if (!hero || (q && ![hero.name, hero.rank, hero.title].some((t) => t && normName(t).includes(q)))) return;
      if (!skip.has(code)) out.push({ hero, code, skin: false, token: code });
      if (e.skin && !skip.has(code + 'S')) out.push({ hero, code, skin: true, token: code + 'S' });
    });
    onlyCodes.forEach((code) => {
      const hero = byCode.get(code);
      if (!hero || have.has(code) || skip.has(code + 'S')) return;
      if (q && ![hero.name, hero.rank, hero.title].some((t) => t && normName(t).includes(q))) return;
      out.push({ hero, code, skin: true, only: true, token: code + 'S' });
    });
    return out.sort((x, y) => x.hero.name.localeCompare(y.hero.name, 'ru') || x.hero.rank.localeCompare(y.hero.rank) || Number(x.skin) - Number(y.skin));
  }

  // Настройки профиля из profiles.json (пишет бот): ID → { tg, past, av }. Хранятся только отличия от умолчаний:
  // имя Telegram скрыто (tg 0), прошлые ники видны (past 1), аватар из Telegram (av '').
  // tiles — выбранные плитки визитки (tickets/profile-summary.md): коды через запятую, '' — по умолчанию.
  // fav — любимые карты (tickets/fav-cards.md): «код,кодS» (S — скин), '' — нет.
  // bpos — видимая полоса баннера в строках «Игроков» и «Рейтингов»: % по вертикали (object-position), 50 — по центру (tickets/banner-strip.md).
  const PROFILE_DEFAULTS = { tg: false, past: true, av: '', tiles: '', fav: '', bpos: 50 };
  // Целое 0–100 (число или строка из цифр), иначе null.
  function parseBpos(v) {
    const ok = typeof v === 'number' ? Number.isInteger(v) : /^\d{1,3}$/.test(String(v));
    const n = Number(v);
    return ok && n >= 0 && n <= 100 ? n : null;
  }
  // Высота рамки выбора полосы в % высоты кадра 16:9 (tickets/banner-strip-video.md): строка W×H показывает H/(W·9/16) кадра.
  // Нет размеров строки — 14 (как было); не больше 100 и не меньше 3.
  function bposFrameH(rowW, rowH) {
    const w = Number(rowW);
    const h = Number(rowH);
    if (!(w > 0) || !(h > 0)) return 14;
    return Math.round(Math.max(3, Math.min(100, (h / w) * (16 / 9) * 100)) * 100) / 100;
  }
  // Версия баннера в profiles.json (tickets/banners-all.md): время записи в base36; мусор — нет баннера.
  const bannerVersion = (v) => (typeof v === 'string' && /^[0-9a-z]{1,12}$/.test(v) ? v : '');
  // История баннеров игрока (tickets/banner-history.md): до 5 прежних, новые сверху. v — версия баннера, vid / pic — sha git-blob'ов
  // видео и заставки в медиа (вернуть = сослаться на тот же blob, без загрузки), at — когда ушёл в историю (мс). Заставка живёт файлом
  // banners/<ID>/<v>.jpg, видео — только в истории git. vid пуст — прежний баннер был картинкой; pic пуст — видео без заставки.
  const BHIST_MAX = 5;
  const gitSha = (v) => (typeof v === 'string' && /^[0-9a-f]{40}$/.test(v) ? v : '');
  function bannerHist(list) {
    const out = [];
    (Array.isArray(list) ? list : []).forEach((x) => {
      if (!x || typeof x !== 'object') return;
      const v = bannerVersion(x.v);
      const vid = gitSha(x.vid);
      const pic = gitSha(x.pic);
      if (!v || (!vid && !pic) || out.some((o) => o.v === v)) return;
      out.push({ v, vid, pic, at: Number.isFinite(x.at) ? x.at : 0 });
    });
    return out.slice(0, BHIST_MAX);
  }
  // /start bh_<версия> — вернуть прежний баннер, /start bhdel_<версия> — убрать его из истории. Не наш код — null.
  function parseBannerHistCode(code) {
    const m = String(code || '').match(/^(bh|bhdel)_([0-9a-z]{1,12})$/);
    return m ? { act: m[1] === 'bh' ? 'restore' : 'drop', v: m[2] } : null;
  }
  const bannerHistCode = (act, v) => `${act === 'drop' ? 'bhdel' : 'bh'}_${v}`;
  function profileMap(data) {
    const map = new Map();
    const src = (data && data.profiles && typeof data.profiles === 'object') ? data.profiles : {};
    Object.entries(src).forEach(([id, x]) => {
      if (!/^\d+$/.test(id) || !x || typeof x !== 'object') return;
      const banner = bannerVersion(x.banner);
      const bhist = bannerHist(x.bhist);
      map.set(id, { tg: x.tg === 1, past: x.past !== 0, av: parseAvatarCode(x.av) ? x.av : '', tiles: parseTiles(x.tiles).join(','), fav: favString(parseFav(x.fav)), bpos: parseBpos(x.bpos) === null ? 50 : parseBpos(x.bpos), ...(banner ? { banner, bvid: x.bvid === 1 } : {}), ...(bhist.length ? { bhist } : {}) });
    });
    return map;
  }
  const profileOf = (profiles, id) => ({ ...PROFILE_DEFAULTS, ...((id && profiles && profiles.get && profiles.get(String(id))) || {}) });

  // Код для бота: «set_tg0_past1_a07-2», аватар из Telegram — «avtg». Не больше 64 символов [A-Za-z0-9_-].
  // Плитки визитки — «tl-pu-lk», по умолчанию — «tldef»; не названы (старый код) — не меняются.
  const profileStartCode = (s) => `set_tg${s.tg ? 1 : 0}_past${s.past ? 1 : 0}_${s.av || 'avtg'}${s.tiles === undefined ? '' : `_${parseTiles(s.tiles).length ? `tl-${parseTiles(s.tiles).join('-')}` : 'tldef'}`}${s.bpos === undefined || parseBpos(s.bpos) === null ? '' : `_bp${parseBpos(s.bpos)}`}`;
  // Разбор кода из /start: { tg?, past?, av? } — только названные части; неверный код — null.
  function parseProfileCode(code) {
    const s = String(code || '');
    if (s.length > 64 || !/^[A-Za-z0-9_-]+$/.test(s) || !s.startsWith('set_')) return null;
    const parts = s.slice(4).split('_');
    const out = {};
    for (const part of parts) {
      let m;
      if ((m = part.match(/^tg([01])$/))) out.tg = m[1] === '1';
      else if ((m = part.match(/^past([01])$/))) out.past = m[1] === '1';
      else if (part === 'avtg') out.av = '';
      else if (part === 'tldef') out.tiles = '';
      else if (/^bp\d{1,3}$/.test(part)) { const b = parseBpos(part.slice(2)); if (b === null) return null; out.bpos = b; }
      else if (/^tl(-[a-z]{2})+$/.test(part)) out.tiles = parseTiles(part.slice(3).split('-')).join(','); // чужие коды отбрасываются
      else if (parseAvatarCode(part)) out.av = part;
      else return null;
    }
    return Object.keys(out).length ? out : null;
  }

  // Поиск игрока (без регистра — это удобство): по имени на сайте, имени Telegram и прошлым никам.
  const playerMatches = (p, q) => !q || [p.name, p.tgName, ...((p.past || []).map((x) => x.nick))].some((n) => n && normName(n).includes(q));

  // Старая ссылка #player= со строчным ником (ключи без ID раньше были без регистра): точный ключ — он, иначе ник
  // без регистра, если такой игрок ровно один. Не нашёлся — ключ как есть.
  function resolvePlayerKey(list, key) {
    const k = String(key || '');
    if (!k.startsWith('n:') || (list || []).some((p) => p.key === k)) return k;
    const same = (list || []).filter((p) => p.key.startsWith('n:') && normName(p.key.slice(2)) === normName(k.slice(2)));
    return same.length === 1 ? same[0].key : k;
  }

  // Все игроки: имя (последнее известное), с какого времени, конкурсы, число записей в рекордах, идущий конкурс.
  // pullData — pull-stats.json: игроки только с крутками тоже в списке (имя оттуда — если другого нет), pulls — круток всего.
  // nicks — gameNickMap(nicks.json): у игрока с ID имя — ник в игре, tgName — имя Telegram, past — прошлые ники.
  // profiles — profileMap(profiles.json): передана — имя Telegram только у включивших, прошлые ники — кроме скрывших.
  // cardData — cards.json: владельцы карт тоже в списке, cards — сколько их героев видели.
  function playerDirectory(events, contests, live, pullData, nicks, profiles, cardData) {
    const map = new Map();
    const get = (key, id) => {
      if (!map.has(key)) map.set(key, { key, id: id ? String(id) : '', name: '', nameAt: '', tgName: '', tgAt: '', since: '', last: '', contests: 0, records: 0, pulls: 0, cards: 0, skins: 0, live: null });
      return map.get(key);
    };
    const touch = (p, name, at, fromTelegram) => {
      if (name && at >= p.nameAt) { p.name = name; p.nameAt = at; }
      if (!p.name && name) p.name = name;
      if (fromTelegram && name && (at >= p.tgAt || !p.tgName)) { p.tgName = name; p.tgAt = at; }
      if (at && (!p.since || at < p.since)) p.since = at;
      if (at > p.last) p.last = at;
    };
    (events || []).forEach((ev) => {
      const seen = new Set();
      (ev.rows || []).forEach((row) => {
        const key = recordPlayerKey(row);
        const p = get(key, row.tgId);
        if (!seen.has(key)) { p.records += 1; seen.add(key); }
        touch(p, row.player, String(ev.date || ''));
      });
    });
    const liveContest = live && live.contest;
    (contests || []).forEach((c) => {
      if (liveContest && c.id === liveContest.id) return;
      (c.players || []).forEach((x) => {
        const p = get(`id:${x.id}`, x.id);
        p.contests += 1;
        touch(p, x.name, contestAt(c), true);
      });
    });
    if (liveContest && !(contests || []).some((c) => c.id === liveContest.id)) {
      const at = String(live.savedAt || '') || unixIso(liveContest.startedAt);
      (liveContest.players || []).forEach((x, i) => {
        const p = get(`id:${x.id}`, x.id);
        p.live = { place: x.place || i + 1, points: x.points, pulls: x.pulls, of: liveContest.players.length };
        touch(p, x.name, at, true);
      });
    }
    Object.entries((pullData && pullData.players) || {}).forEach(([id, x]) => {
      if (!/^\d+$/.test(id) || !x) return;
      const p = get(`id:${id}`, id);
      p.pulls = Number(x.pulls) || 0;
      if (!p.name && x.name) p.name = String(x.name);
      if (!p.tgName && x.name) p.tgName = String(x.name);
    });
    [...new Set([...Object.keys((cardData && cardData.owners) || {}), ...Object.keys((cardData && cardData.skinOnly) || {})])].forEach((id) => {
      if (!/^\d+$/.test(id)) return;
      const p = get(`id:${id}`, id);
      const n = cardOwnedCounts(cardData, id);
      p.cards = n.cards;
      p.skins = n.skins;
      if (!p.name) p.name = (nicks && nicks.get && nicks.get(id) && nicks.get(id).nick) || `ID ${id}`;
    });
    return [...map.values()].map(({ nameAt, tgAt, ...p }) => {
      const nick = p.id && nicks && nicks.get ? nicks.get(p.id) : null;
      if (!nick) return { ...p, tgName: '', past: [] };
      const pr = profiles ? profileOf(profiles, p.id) : null;
      return {
        ...p, name: nick.nick,
        tgName: p.tgName && p.tgName !== nick.nick && (!pr || pr.tg) ? p.tgName : '',
        past: pr && !pr.past ? [] : nick.past || [],
      };
    })
      .sort((a, b) => (b.contests + b.records + (b.live ? 1 : 0)) - (a.contests + a.records + (a.live ? 1 : 0))
        || b.last.localeCompare(a.last) || b.pulls - a.pulls || a.name.localeCompare(b.name, 'ru'));
  }

  // «Зал славы»: все SSS и SS из конкурсов со сводкой (SSS сверху, внутри по времени) и кто выбил больше всех.
  function hallOfFame(contests) {
    const legends = [];
    (contests || []).forEach((c) => {
      if (!c.stats) return;
      [['SSS', c.stats.sss], ['SS', c.stats.ss]].forEach(([rank, list]) => (list || []).forEach((x) => {
        legends.push({ hero: x.hero, rank, player: x.player, id: legendOwnerId(c.players, x), contest: c.name, contestId: c.id, date: x.date || 0 });
      }));
    });
    legends.sort((a, b) => (a.rank === b.rank ? 0 : a.rank === 'SSS' ? -1 : 1) || a.date - b.date);
    const byPlayer = new Map();
    legends.forEach((x) => {
      const key = x.id ? `id:${x.id}` : `n:${normName(x.player)}`;
      const p = byPlayer.get(key) || { key: x.id ? key : '', name: x.player, sss: 0, ss: 0, last: 0 };
      p[x.rank === 'SSS' ? 'sss' : 'ss'] += 1;
      if (x.date >= p.last) { p.last = x.date; p.name = x.player; }
      byPlayer.set(key, p);
    });
    const leaders = [...byPlayer.values()].sort((a, b) => (b.sss + b.ss) - (a.sss + a.ss) || b.sss - a.sss || a.last - b.last).slice(0, 5);
    return { legends, leaders };
  }

  // Профиль игрока: шапка, плитки, идущий конкурс, все конкурсы и рекорды.
  function playerProfile(events, contests, live, key, pullData, nicks, profiles) {
    const info = playerDirectory(events, contests, live, pullData, nicks, profiles).find((p) => p.key === key)
      || { key, id: key.startsWith('id:') ? key.slice(3) : '', name: '', tgName: '', past: [], since: '', last: '', contests: 0, records: 0, pulls: 0, live: null };
    const id = key.startsWith('id:') ? key.slice(3) : '';
    const liveContest = live && live.contest;
    const list = id ? (contests || []).filter((c) => !(liveContest && c.id === liveContest.id)).map((c) => {
      const players = c.players || [];
      const p = players.find((x) => String(x.id) === id);
      if (!p) return null;
      const legends = [...((c.stats && c.stats.sss) || []).map((x) => ({ ...x, rank: 'SSS' })), ...((c.stats && c.stats.ss) || []).map((x) => ({ ...x, rank: 'SS' }))]
        .filter((x) => legendOwnerId(players, x) === id).sort((a, b) => a.date - b.date);
      return {
        id: c.id, name: c.name, startedAt: c.startedAt, endedAt: c.endedAt, limit: c.limit || 100, of: players.length,
        place: p.place, points: p.points, pulls: p.pulls, ranks: p.ranks || {},
        best: legends.length ? legends.map((x) => `${x.hero} (${x.rank})`) : (p.best || []),
      };
    }).filter(Boolean).sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0)) : [];
    const rec = playerRecords(events || [], key);
    const liveRow = id && liveContest && !(contests || []).some((c) => c.id === liveContest.id)
      ? (liveContest.players || []).map((x, i) => ({ ...x, place: x.place || i + 1 })).find((x) => String(x.id) === id) : null;
    const places = list.map((c) => c.place).filter(Boolean);
    const recPlaces = rec.best.map((b) => b.rank);
    return {
      key, id, name: info.name || rec.name, tgName: info.tgName || '', past: info.past || [], since: info.since,
      tiles: {
        contests: list.length,
        bestPlace: places.length ? Math.min(...places) : null,
        sss: list.reduce((n, c) => n + (c.ranks.SSS || 0), 0),
        ss: list.reduce((n, c) => n + (c.ranks.SS || 0), 0),
        records: rec.weeks.length,
        recordEvents: rec.best.length,
        recordBest: recPlaces.length ? Math.min(...recPlaces) : null,
      },
      live: liveRow ? { name: liveContest.name, endsAt: liveContest.endsAt || 0, limit: liveContest.limit || 100, of: (liveContest.players || []).length, place: liveRow.place, points: liveRow.points, pulls: liveRow.pulls } : null,
      contests: list,
      records: rec,
      empty: !list.length && !rec.weeks.length && !liveRow,
    };
  }

  // ---------- Общая статистика круток (pull-stats.json от бота, tickets/pull-stats.md) ----------

  // Сводка по чату: '' — все чаты. Нет файла или такого чата — null.
  function pullScope(data, chatId) {
    if (!data || !data.all) return null;
    if (!chatId) return data.all;
    return (data.byChat && data.byChat[chatId]) || null;
  }

  // Игрок в сводке по ключу профиля (id:…). Нет — null.
  function pullPlayer(data, key) {
    const id = String(key || '').startsWith('id:') ? String(key).slice(3) : '';
    return (id && data && data.players && data.players[id]) || null;
  }

  // «Удача»: средние очки за крутку игрока ÷ среднее по всем. Меньше 50 круток — «мало данных».
  function pullLuck(player, min = 50) {
    if (!player || player.luck == null || !(player.pulls >= min)) return { value: null, num: '', note: 'мало данных', text: 'мало данных' };
    const value = player.luck;
    const num = `×${value.toFixed(2).replace('.', ',')}`;
    const note = value >= 1.05 ? 'везёт больше среднего' : value <= 0.95 ? 'везёт меньше среднего' : 'как в среднем';
    return { value, num, note, text: `${num} — ${note}` };
  }
  // Удача процентом (tickets/luck-percent.md): доля других игроков с pulls >= min, у кого удача строго меньше, 0–100.
  // Игрок без данных или не с кем сравнить — null. players — объект pull-stats (players) или список.
  function luckPercentile(players, player, min = 50) {
    const me = pullLuck(player, min).value;
    if (me == null) return null;
    const list = Array.isArray(players) ? players : Object.values(players || {});
    const others = list.filter((p) => p !== player).map((p) => pullLuck(p, min).value).filter((v) => v != null);
    if (!others.length) return null;
    return Math.round((100 * others.filter((v) => v < me).length) / others.length);
  }
  const luckPctText = (pct) => `${pct}\u00a0%`;

  // Выпавшие герои игрока → id героев сайта. Сравнение по имени (normName) и рангу; если таких героев
  // несколько (разные аниме) или ни одного — пропуск.
  function pullHeroIds(data, player, heroes) {
    const byKey = new Map();
    (heroes || []).forEach((h) => {
      const key = `${h.rank}|${normName(h.name)}`;
      if (!byKey.has(key)) byKey.set(key, new Set());
      byKey.get(key).add(heroId(h));
    });
    const ids = new Set();
    ((player && player.heroes) || []).forEach((i) => {
      const pair = data && data.heroList && data.heroList[i];
      if (!pair) return;
      const found = byKey.get(`${pair[1]}|${normName(pair[0])}`);
      if (found && found.size === 1) ids.add([...found][0]);
    });
    return [...ids];
  }

  // Автоотметка коллекции: только добавляет. done — уже разобранные герои (код → true, если карту добавили крутки).
  // Карта, которая уже была в коллекции, тоже запоминается: снимешь её вручную — сама она не вернётся.
  function pullAutoMark(collection, ids, done, heroes) {
    const codeOf = new Map((heroes || []).map((h) => [heroId(h), heroCode(h)]));
    const next = { ...(done || {}) };
    const add = [];
    ids.forEach((id) => {
      const code = codeOf.get(id);
      if (!code || code in next) return;
      next[code] = !collection[id];
      if (!collection[id]) add.push(id);
    });
    return { add, done: next };
  }

  // ---------- Меню сайта: 5 вкладок по задачам игрока (tickets/redesign.md, часть 1) ----------
  // Одно меню для телефона и ПК. Порядок вкладок — порядок в меню; tabs — разделы группы в порядке полоски под шапкой,
  // первый открытый — раздел по умолчанию. «Профиль» в группе «Я» — свой; чужой профиль страница относит к «Сообществу».
  const NAV_GROUPS = [
    { id: 'home', icon: '🏠', label: 'Главная', tabs: ['home'] },
    { id: 'me', icon: '👤', label: 'Я', tabs: ['collection', 'profile'] },
    { id: 'grow', icon: '💪', label: 'Качать', tabs: ['top', 'battle', 'amulets', 'evolution'] },
    { id: 'community', icon: '👥', label: 'Сообщество', tabs: ['contests', 'records', 'ratings', 'players', 'stats'] },
    { id: 'help', icon: '📖', label: 'Справка', tabs: ['events', 'news', 'cards', 'card', 'compare', 'rules', 'admin', 'heroes', 'seasons', 'add', 'export', 'antistress'] },
  ];
  // Группы только с открытыми разделами (shown — какие видны этому посетителю); пустая группа не показывается.
  function navGroups(shown) {
    const open = new Set(shown || []);
    return NAV_GROUPS.map((g) => ({ ...g, tabs: g.tabs.filter((t) => open.has(t)) })).filter((g) => g.tabs.length);
  }
  const navGroupOf = (tab) => (NAV_GROUPS.find((g) => g.tabs.includes(tab)) || { id: '' }).id;

  // ---------- Картинки карт и коллекция из карт (cards.json пишет бот, tickets/hero-images.md) ----------

  // Картинки героя по коду: сначала без скина, потом скины по имени. file — имя без .jpg (миниатюра — file + '.s').
  function cardImages(data, code) {
    const x = data && data.images && data.images[code];
    if (!x) return [];
    // v — версия картинки (замена при новом дизайне, tickets/card-replace.md): страница добавляет ?v=, чтобы не брать старую из кэша.
    const ver = (skin) => {
      const v = x.v && typeof x.v === 'object' ? String(x.v[skin] || '') : '';
      return /^[0-9a-z]{1,16}$/.test(v) ? { v } : {};
    };
    const list = x.img ? [{ file: String(code), skin: '', ...ver('') }] : [];
    Object.keys(x.skins || {}).sort((a, b) => a.localeCompare(b, 'ru')).forEach((skin) => {
      const file = String(x.skins[skin] || '');
      if (/^[0-9a-z]+(~[A-Za-z0-9]+)?$/.test(file)) list.push({ file, skin, ...ver(skin) });
    });
    return list;
  }

  // Картинка строго своей версии (tickets/thumbs-strict.md): карта — только без скина, скин — первый скин по имени. Нет — null.
  const versionPic = (pics, skin) => (pics || []).find((x) => (skin ? !!x.skin : !x.skin)) || null;

  // Карты игрока из cards.json: [[код, скин или '', уровень]]. Нет — пустой список.
  function cardOwned(data, id) {
    const list = data && data.owners && data.owners[String(id || '')];
    return Array.isArray(list) ? list.filter((x) => Array.isArray(x) && x[0]) : [];
  }

  // «Только скин» из cards.json (skinOnly: ID → [[код, скин]], tickets/skin-only.md): скин куплен, героя у игрока нет.
  // Запись героя в owners важнее — такой скин уже там, и дубль не берётся.
  function cardSkinOnly(data, id) {
    const list = data && data.skinOnly && data.skinOnly[String(id || '')];
    if (!Array.isArray(list)) return [];
    const have = new Set(cardOwned(data, id).map((x) => x[0]));
    return list.filter((x) => Array.isArray(x) && x[0] && x[1] && !have.has(x[0]));
  }

  // Подтверждено ботом: cards — разные герои, skins — разные пары герой+скин (и «только скин»: это скин, а не карта).
  // known — только эти коды (null — все).
  function cardOwnedCounts(data, id, known) {
    const list = cardOwned(data, id).filter((x) => !known || known.has(x[0]));
    const only = cardSkinOnly(data, id).filter((x) => !known || known.has(x[0]));
    const skins = new Set([...list.filter((x) => x[1]), ...only].map((x) => `${x[0]}|${x[1]}`));
    return { cards: new Set(list.map((x) => x[0])).size, skins: skins.size };
  }

  // Автоотметка «только скин» из карт: есть скин в cards.json (skinOnly), героя нет ни в коллекции, ни среди добавляемых.
  // collection — id → запись (с уже добавленными картами), done — разобранное (код~ → true, если отметили). Отметки только
  // добавляют; снятое вручную само не вернётся. → { add: [id героев], done }.
  function cardSkinOnlyMark(collection, only, done, heroes) {
    const byCode = new Map((heroes || []).map((h) => [heroCode(h), h]));
    const next = { ...(done || {}) };
    const add = [];
    (only || []).forEach(([code]) => {
      const hero = byCode.get(code);
      const key = `${code}~`;
      if (!hero || !hero.skin || key in next) return;
      const id = heroId(hero);
      next[key] = !collection[id] && !add.includes(id);
      if (next[key]) add.push(id);
    });
    return { add, done: next };
  }

  // Автоотметка из карт — как из круток: только добавляет. done — разобранное (код → true, если добавили карты;
  // «код*» — скин). Есть хоть один скин у игрока — отмечается версия со скином. Снятое вручную само не вернётся.
  function cardAutoMark(collection, owned, done, heroes) {
    const byCode = new Map((heroes || []).map((h) => [heroCode(h), h]));
    const next = { ...(done || {}) };
    const add = [];
    const skins = [];
    const have = (id) => !!collection[id] || add.includes(id);
    (owned || []).forEach(([code, skin]) => {
      const hero = byCode.get(code);
      if (!hero) return;
      const id = heroId(hero);
      if (!(code in next)) {
        next[code] = !collection[id];
        if (!collection[id]) add.push(id);
      }
      const key = `${code}*`;
      if (!skin || !hero.skin || key in next || !have(id)) return;
      const hasSkin = collection[id] ? !!collection[id].skin : false;
      next[key] = !hasSkin;
      if (!hasSkin) skins.push(id);
    });
    return { add, skins, done: next };
  }

  // ---------- Лента на главной (tickets/home-feed.md) ----------
  // Событие: { key, type: 'legend'|'art'|'record'|'contest', t (мс), … }; новые сверху, старше 14 дней не берём.
  // data: { pullStats, cards, records, contests, live, heroes, nicks (gameNickMap) }; любое поле может быть пустым.
  const FEED_DAYS = 14;
  function homeFeed(data, now, limit = 20) {
    const d = data || {};
    const from = now - FEED_DAYS * 86400000;
    const heroes = d.heroes || [];
    const nick = (id, name) => { const x = id && d.nicks && d.nicks.get ? d.nicks.get(String(id)) : null; return x ? x.nick : name; };
    const out = [];
    const add = (e) => { if (Number.isFinite(e.t) && e.t >= from && e.t <= now + 3600000) out.push(e); };

    // 🌟 Легендарки (pull-stats.json: legends не всегда есть — тогда пусто).
    const chatTitle = new Map(((d.pullStats && d.pullStats.chats) || []).map((c) => [String(c.id), c.title]));
    const legends = (d.pullStats && (d.pullStats.legends || (d.pullStats.all && d.pullStats.all.legends))) || [];
    legends.forEach((x) => {
      if (!x || !x.hero || !x.date) return;
      const hero = heroes.find((h) => h.name === x.hero && h.rank === x.rank) || heroes.find((h) => h.name === x.hero) || null;
      add({ key: `l:${x.id}:${x.date}:${x.hero}`, type: 'legend', t: x.date * 1000, hero: x.hero, heroId: hero ? heroId(hero) : '', rank: x.rank,
        playerId: x.id ? String(x.id) : '', player: nick(x.id, x.player), chat: chatTitle.get(String(x.chat)) || '' });
    });

    // 🖼 Картинки: версия v — время в мс (base36); картинки одного часа склеиваются.
    const hours = new Map();
    const images = (d.cards && d.cards.images) || {};
    const byCode = new Map(heroes.map((h) => [heroCode(h), h]));
    Object.entries(images).forEach(([code, x]) => {
      if (!x || !x.v || typeof x.v !== 'object') return;
      Object.entries(x.v).forEach(([skin, v]) => {
        if (!/^[0-9a-z]{1,16}$/.test(String(v))) return;
        const t = parseInt(v, 36);
        if (!Number.isFinite(t) || t < from || t > now + 3600000) return;
        const hour = Math.floor(t / 3600000);
        if (!hours.has(hour)) hours.set(hour, []);
        hours.get(hour).push({ code, skin, t, hero: byCode.get(code) || null });
      });
    });
    hours.forEach((list, hour) => {
      list.sort((a, b) => b.t - a.t);
      const skins = list.filter((x) => x.skin).length;
      add({ key: `a:${hour}`, type: 'art', t: list[0].t, cards: list.length - skins, skins,
        thumbs: list.filter((x) => x.hero).slice(0, 4).map((x) => ({ code: x.code, skin: x.skin, heroId: heroId(x.hero), name: x.hero.name })) });
    });

    // 📜 Рекорды: первое место ивента на дату ивента (даты без времени — на полдень по UTC).
    (d.records || []).forEach((ev) => {
      const t = Date.parse(`${String(ev.date || '').slice(0, 10)}T12:00:00Z`);
      const first = [...(ev.rows || [])].sort((a, b) => (a.place || 99) - (b.place || 99))[0];
      if (!first) return;
      add({ key: `r:${ev.id || ev.title}:${ev.date}`, type: 'record', t, title: ev.title, value: first.value, place: first.place || 1,
        playerKey: recordPlayerKey(first), player: first.tgId ? nick(first.tgId, first.player) : first.player });
    });

    // 🎲 Конкурсы: начало и итоги (идущий — только начало).
    const contests = d.contests || [];
    const winners = (c) => [...(c.players || [])].sort((a, b) => (a.place || 99) - (b.place || 99)).slice(0, 3)
      .map((p) => ({ place: p.place, id: p.id ? String(p.id) : '', name: nick(p.id, p.name), points: p.points }));
    contests.forEach((c) => {
      if (c.startedAt) add({ key: `cs:${c.id}`, type: 'contest', phase: 'start', t: c.startedAt * 1000, name: c.name, id: c.id });
      if (c.endedAt) add({ key: `ce:${c.id}`, type: 'contest', phase: 'end', t: c.endedAt * 1000, name: c.name, id: c.id, winners: winners(c) });
    });
    const live = d.live && d.live.contest;
    if (live && live.startedAt && !contests.some((c) => c.id === live.id)) {
      add({ key: `cs:${live.id}`, type: 'contest', phase: 'start', t: live.startedAt * 1000, name: live.name, id: live.id });
    }

    return out.sort((a, b) => b.t - a.t || (a.key < b.key ? -1 : 1)).slice(0, Math.max(0, limit));
  }

  // «только что», «5 мин назад», «2 ч назад», «вчера 21:40», «08.11 21:40» — по местному времени.
  function feedTime(t, now) {
    const diff = now - t;
    const p2 = (n) => String(n).padStart(2, '0');
    const d = new Date(t);
    const clock = `${p2(d.getHours())}:${p2(d.getMinutes())}`;
    if (diff < 60000) return 'только что';
    if (diff < 3600000) return `${Math.floor(diff / 60000)} мин назад`;
    const day = (x) => { const y = new Date(x); return new Date(y.getFullYear(), y.getMonth(), y.getDate()).getTime(); };
    const days = Math.round((day(now) - day(t)) / 86400000);
    if (days === 0) return `${Math.floor(diff / 3600000)} ч назад`;
    if (days === 1) return `вчера ${clock}`;
    return `${p2(d.getDate())}.${p2(d.getMonth() + 1)} ${clock}`;
  }

  // ---------- Каталог «🃏 Карты» (tickets/site-v2-shell.md, часть 2) ----------
  // Сколько картинок собрано: героев с картинкой без скина (из всех героев сайта) и картинок скинов.
  function cardCounts(heroes, data) {
    const images = (data && data.images) || {};
    const withPic = (heroes || []).filter((h) => images[heroCode(h)] && images[heroCode(h)].img).length;
    const skins = (heroes || []).reduce((n, h) => n + cardImages(data, heroCode(h)).filter((x) => x.skin).length, 0);
    return { heroes: (heroes || []).length, withPic, skins };
  }

  // Плитки каталога: фильтр и порядок — ранг (SSS → F), затем сила (strength: меньше — сильнее, как место в топе),
  // затем имя. f: { q, rank, cls, title, pic: ''|'yes'|'no', skin, mine }; owned(h) — своя карта.
  function cardCatalog(heroes, data, f = {}, { owned = () => false, strength = () => 0 } = {}) {
    const q = normName(f.q || '');
    const list = (heroes || []).map((h) => {
      const pics = cardImages(data, heroCode(h));
      // pic — только картинка карты: есть лишь скин — плитка-заглушка со значком 🎭; skins — картинки скинов для наведения.
      const skins = pics.filter((x) => x.skin);
      return { h, pic: versionPic(pics, false), hasImg: pics.some((x) => !x.skin), skinPic: skins.length > 0, skins, mine: !!owned(h) };
    }).filter((x) => (!q || normName(x.h.name).includes(q) || normName(x.h.title || '').includes(q))
      && (!f.rank || x.h.rank === f.rank) && (!f.cls || x.h.cls === f.cls) && (!f.title || (x.h.title || NO_TITLE) === f.title)
      && (f.pic !== 'yes' || x.hasImg) && (f.pic !== 'no' || !x.hasImg) && (!f.skin || x.skinPic) && (!f.mine || x.mine));
    const s = new Map(list.map((x) => [x, strength(x.h)]));
    return list.sort((a, b) => RANKS.indexOf(a.h.rank) - RANKS.indexOf(b.h.rank) || s.get(a) - s.get(b)
      || a.h.name.localeCompare(b.h.name, 'ru'));
  }

  // Блок «🖼 Нужны арты» (tickets/home-art-hunt.md): герои без картинки карты (скин не считается).
  // Сначала те, что, возможно, есть у игрока (owned), затем старшие ранги (SSS → F), затем имя.
  // → { heroes, withPic, missing, items: [{ h, mine }] }, в items — не больше limit.
  function artHunt(heroes, data, { owned = () => false, limit = 6 } = {}) {
    const list = heroes || [];
    const images = (data && data.images) || {};
    const rankOrder = (r) => { const i = RANKS.indexOf(r); return i < 0 ? RANKS.length : i; };
    const miss = list.filter((h) => !(images[heroCode(h)] && images[heroCode(h)].img)).map((h) => ({ h, mine: !!owned(h) }));
    miss.sort((a, b) => Number(b.mine) - Number(a.mine) || rankOrder(a.h.rank) - rankOrder(b.h.rank) || a.h.name.localeCompare(b.h.name, 'ru'));
    return { heroes: list.length, withPic: list.length - miss.length, missing: miss.length, items: miss.slice(0, limit) };
  }

  // Запрос для поиска бота игры: вставляется в личке @AniMatrix_fansBot (как в /cards).
  const artQuery = (h) => `@AniMatrixGame_bot ${h.name}`;

  // ---------- Прогресс по тайтлам (tickets/title-progress.md) ----------
  // owned — функция (герой → есть ли) или набор heroId. Скин не считается: герой либо есть, либо нет.
  // → [{ key, title, have, total, pct, done, ranks: [{ rank, have, total, done, missing: [герой] }] }]; ранги SSS → F, только те, что есть в тайтле.
  function titleProgress(heroes, owned) {
    const has = typeof owned === 'function' ? owned : (h) => !!owned && owned.has(heroId(h));
    const byTitle = new Map();
    const seen = new Set();
    (heroes || []).forEach((h) => {
      const id = heroId(h);
      if (seen.has(id)) return;
      seen.add(id);
      const title = h.title || NO_TITLE;
      const key = normName(title);
      if (!byTitle.has(key)) byTitle.set(key, { key, title, have: 0, total: 0, pct: 0, done: false, ranks: new Map() });
      const t = byTitle.get(key);
      if (!t.ranks.has(h.rank)) t.ranks.set(h.rank, { rank: h.rank, have: 0, total: 0, done: false, missing: [] });
      const r = t.ranks.get(h.rank);
      const mine = !!has(h);
      t.total += 1;
      r.total += 1;
      if (mine) { t.have += 1; r.have += 1; } else r.missing.push(h);
    });
    const order = (rank) => { const i = RANKS.indexOf(rank); return i < 0 ? RANKS.length : i; };
    return [...byTitle.values()].map((t) => ({
      ...t,
      pct: t.total ? t.have / t.total * 100 : 0,
      done: t.total > 0 && t.have === t.total,
      ranks: [...t.ranks.values()].sort((a, b) => order(a.rank) - order(b.rank)).map((r) => ({
        ...r, done: r.total > 0 && r.have === r.total, missing: r.missing.sort((a, b) => a.name.localeCompare(b.name, 'ru')),
      })),
    }));
  }

  // Порядок списка тайтлов: close — ближе к полному (процент, затем больше героев), alpha — по алфавиту, size — по числу героев.
  // started — только начатые (хотя бы один герой есть).
  function sortTitleProgress(list, { sort = 'close', started = false } = {}) {
    const byName = (a, b) => a.title.localeCompare(b.title, 'ru');
    const cmp = {
      close: (a, b) => b.pct - a.pct || b.total - a.total || byName(a, b),
      alpha: byName,
      size: (a, b) => b.total - a.total || b.pct - a.pct || byName(a, b),
    }[sort] || byName;
    return (list || []).filter((t) => !started || t.have > 0).sort(cmp);
  }

  // Для профиля: сколько тайтлов, начатых и полностью собранных, и пять ближайших к полному из начатых.
  function titleSummary(list, top = 5) {
    const all = list || [];
    const started = all.filter((t) => t.have > 0);
    return { total: all.length, started: started.length, full: all.filter((t) => t.done).length, top: sortTitleProgress(started, { sort: 'close' }).slice(0, top) };
  }

  // Герои игрока без скинов: подтверждённые ботом карты (cards.json) и выпавшие в круток (pull-stats.json) — как в рейтинге «Коллекционеры».
  function confirmedHeroIds(heroes, cards, pulls, id) {
    const byCode = new Map((heroes || []).map((h) => [heroCode(h), heroId(h)]));
    const ids = new Set();
    cardOwned(cards, id).forEach(([code]) => { if (byCode.has(code)) ids.add(byCode.get(code)); });
    pullHeroIds(pulls, pullPlayer(pulls, `id:${id}`), heroes).forEach((x) => ids.add(x));
    return ids;
  }

  // ---------- «📊 Рейтинги» (tickets/site-v2-shell.md, часть 3) ----------
  // Только из файлов сайта. Строка: { key, name, place, value, note }; одинаковый счёт — одно место. Пустая вкладка — [].
  // Вкладки «Помощники» нет (null), пока в cards.json нет поля credits.
  // 1 карта, 2 карты, 5 карт.
  function plural(n, one, few, many) {
    const d = Math.abs(n) % 100;
    const u = d % 10;
    return d > 10 && d < 20 ? many : u === 1 ? one : u >= 2 && u <= 4 ? few : many;
  }
  // Вклад игрока в картинки (cards.json: credits — всего, creditsBy — карты и скины, tickets/art-contest.md).
  // → { total, hero, skin, split, text } | null; split — есть разбивка; text — «3 карты · 1 скин» (нулевая часть не пишется),
  // без разбивки — «4 картинки». Счёт до разбивки (credits больше суммы) — «· ещё N».
  function cardCredits(cards, id) {
    const credits = (cards && cards.credits) || {};
    const by = cards && cards.creditsBy && cards.creditsBy[id];
    const hero = by ? Number(by.hero) || 0 : 0;
    const skin = by ? Number(by.skin) || 0 : 0;
    const total = Math.max(Number(credits[id]) || 0, hero + skin);
    if (total <= 0) return null;
    if (!by || hero + skin <= 0) return { total, hero: 0, skin: 0, split: false, text: `${total} ${plural(total, 'картинка', 'картинки', 'картинок')}` };
    const parts = [hero ? `${hero} ${plural(hero, 'карта', 'карты', 'карт')}` : '', skin ? `${skin} ${plural(skin, 'скин', 'скина', 'скинов')}` : ''];
    const rest = total - hero - skin;
    return { total, hero, skin, split: true, text: [...parts, rest ? `ещё ${rest}` : ''].filter(Boolean).join(' · ') };
  }
  // ---------- Тир-лист «Топа» (tickets/tier-list.md) ----------
  // Ряды по проценту «Побед всего»: граница — в верхний ряд. Процент берётся как в таблице (до десятых),
  // чтобы «80,0 %» в таблице и ряд T0 не расходились.
  const TOP_TIERS = [{ id: 'T0', min: 80 }, { id: 'T1', min: 60 }, { id: 'T2', min: 40 }, { id: 'T3', min: 20 }, { id: 'T4', min: -Infinity }];
  function tierOf(wins) {
    if (typeof wins !== 'number' || !Number.isFinite(wins)) return null;
    const p = Math.round(wins * 1000) / 10;
    return TOP_TIERS.find((t) => p >= t.min).id;
  }
  // rows — строки топа после фильтров; winsOf(row) → доля 0–1 или null. Все пять рядов (пустые тоже), внутри — по убыванию
  // процента (равные — в прежнем порядке); строки без процента — ряд «—» в конце, только если такие есть.
  function tierRows(rows, winsOf = (r) => r.wins) {
    const out = TOP_TIERS.map((t) => ({ id: t.id, items: [] }));
    const none = [];
    (rows || []).forEach((r) => {
      const id = tierOf(winsOf(r));
      if (id) out.find((t) => t.id === id).items.push(r);
      else none.push(r);
    });
    out.forEach((t) => { t.items = t.items.map((r, i) => [r, i]).sort((a, b) => winsOf(b[0]) - winsOf(a[0]) || a[1] - b[1]).map(([r]) => r); });
    if (none.length) out.push({ id: '—', items: none });
    return out;
  }

  function rankRows(rows, cmp) {
    const sorted = rows.sort((a, b) => cmp(a, b) || String(a.name).localeCompare(String(b.name), 'ru'));
    return sorted.map((r, i) => ({ ...r, place: sorted.findIndex((x) => cmp(x, r) === 0) + 1 }));
  }
  function ratings({ contests, pulls, events, cards, heroes } = {}) {
    const keyOf = (id, name) => (id ? `id:${id}` : `n:${String(name || '').trim()}`);
    const pullPlayers = Object.entries((pulls && pulls.players) || {});
    const nameOf = new Map(pullPlayers.map(([id, p]) => [`id:${id}`, p.name || '']));

    // Конкурсы: побед, затем подиумов, затем лучшее место. Итоги — свежие сверху, имя — из последнего.
    const byContest = new Map();
    (contests || []).forEach((c) => (c.players || []).forEach((p) => {
      const key = keyOf(p.id, p.name);
      const x = byContest.get(key) || { key, name: p.name || '', wins: 0, podiums: 0, best: Infinity };
      if (p.place === 1) x.wins += 1;
      if (p.place >= 1 && p.place <= 3) x.podiums += 1;
      if (p.place >= 1) x.best = Math.min(x.best, p.place);
      byContest.set(key, x);
    }));
    const contestRows = rankRows([...byContest.values()].filter((x) => x.best < Infinity),
      (a, b) => b.wins - a.wins || b.podiums - a.podiums || a.best - b.best)
      .map((x) => ({ key: x.key, name: x.name, place: x.place, value: `🥇 ${x.wins}`, note: `подиумов ${x.podiums} · лучшее место №${x.best}` }));

    // Легендарки: SSS + SS из общей статистики круток; при равенстве важнее SSS.
    const legendRows = rankRows(pullPlayers.map(([id, p]) => ({ key: `id:${id}`, name: p.name || '', sss: p.sss || 0, ss: p.ss || 0 }))
      .filter((x) => x.sss + x.ss > 0), (a, b) => (b.sss + b.ss) - (a.sss + a.ss) || b.sss - a.sss)
      .map((x) => ({ key: x.key, name: x.name, place: x.place, value: String(x.sss + x.ss), note: `SSS ${x.sss} · SS ${x.ss}` }));

    // Удача: как в профиле, от luckMin круток; «мало данных» не показывается.
    const min = (pulls && pulls.luckMin) || 50;
    // Значение — процент (tickets/luck-percent.md), порядок — по той же удаче; сравнить не с кем — множитель.
    const luckRows = rankRows(pullPlayers.map(([id, p]) => ({ key: `id:${id}`, name: p.name || '', pulls: p.pulls || 0, luck: pullLuck(p, min), pct: luckPercentile(pulls.players, p, min) }))
      .filter((x) => x.luck.value != null), (a, b) => b.luck.value - a.luck.value)
      .map((x) => ({ key: x.key, name: x.name, place: x.place, value: x.pct == null ? x.luck.num : luckPctText(x.pct), note: `${x.pct == null ? x.luck.note : x.luck.num} · круток ${x.pulls}` }));

    // Рекорды: первых мест по ивентам (лучший результат игрока в ивенте), затем мест в топ-3.
    const byRecord = new Map();
    recordLeaders(events || []).forEach((g) => g.players.filter((p) => p.place <= 3).forEach((p) => {
      const x = byRecord.get(p.key) || { key: p.key, name: p.player, firsts: 0, top3: 0 };
      if (p.place === 1) x.firsts += 1;
      x.top3 += 1;
      byRecord.set(p.key, x);
    }));
    const recordRows = rankRows([...byRecord.values()], (a, b) => b.firsts - a.firsts || b.top3 - a.top3)
      .map((x) => ({ key: x.key, name: x.name, place: x.place, value: `🥇 ${x.firsts}`, note: `в топ-3: ${x.top3}` }));

    // Коллекционеры: разные герои из круток и присланных карт, без повторов; скины (пары герой+скин из cards.json) — отдельно.
    // Порядок — по картам, при равенстве — по скинам.
    const byCode = new Map((heroes || []).map((h) => [heroCode(h), heroId(h)]));
    const owned = new Map();
    const skinsOf = new Map();
    const add = (id, heroIdValue) => { if (!owned.has(id)) owned.set(id, new Set()); owned.get(id).add(heroIdValue); };
    pullPlayers.forEach(([id, p]) => pullHeroIds(pulls, p, heroes).forEach((h) => add(id, h)));
    [...new Set([...Object.keys((cards && cards.owners) || {}), ...Object.keys((cards && cards.skinOnly) || {})])].forEach((id) => {
      cardOwned(cards, id).forEach(([code]) => { if (byCode.has(code)) add(id, byCode.get(code)); });
      skinsOf.set(id, cardOwnedCounts(cards, id, byCode).skins);
    });
    const collectorRows = rankRows([...owned].map(([id, set]) => ({ key: `id:${id}`, name: nameOf.get(`id:${id}`) || '', n: set.size, s: skinsOf.get(id) || 0 })).filter((x) => x.n > 0),
      (a, b) => b.n - a.n || b.s - a.s).map((x) => ({ key: x.key, name: x.name, place: x.place,
      value: `${x.n} ${plural(x.n, 'карта', 'карты', 'карт')} · ${x.s} ${plural(x.s, 'скин', 'скина', 'скинов')}`, note: '' }));

    // Помощники: картинки карт и скинов, добавленные благодаря игроку (cards.json, credits и creditsBy — пишет бот).
    // По сумме, при равенстве — больше карт выше; без разбивки — одно число, как раньше.
    const credits = cards && cards.credits && typeof cards.credits === 'object' ? cards.credits : null;
    const helperIds = credits ? [...new Set([...Object.keys(credits), ...Object.keys((cards.creditsBy && typeof cards.creditsBy === 'object' && cards.creditsBy) || {})])] : [];
    const helperRows = credits ? rankRows(helperIds.map((id) => ({ key: `id:${id}`, name: nameOf.get(`id:${id}`) || '', c: cardCredits(cards, id) }))
      .filter((x) => x.c), (a, b) => b.c.total - a.c.total || b.c.hero - a.c.hero)
      .map((x) => ({ key: x.key, name: x.name, place: x.place, value: x.c.split ? x.c.text : String(x.c.total), note: x.c.split ? `всего ${x.c.total}` : 'картинок' })) : null;

    return { contests: contestRows, legends: legendRows, luck: luckRows, records: recordRows, collectors: collectorRows, helpers: helperRows };
  }

  // Разобранные герои для облака Telegram: коды через запятую, «+» — карту добавили крутки.
  const packPullMarks = (done) => Object.keys(done || {}).sort().map((code) => code + (done[code] ? '+' : '')).join(',');
  function unpackPullMarks(text) {
    const done = {};
    String(text || '').split(',').filter(Boolean).forEach((part) => { done[part.replace(/\+$/, '')] = part.endsWith('+'); });
    return done;
  }

  // ---------- Файл базы ----------

  const isText = (v) => typeof v === 'string' && v.trim() !== '';
  const isNumber = (v) => typeof v === 'number' && Number.isFinite(v);

  // Настройки расчёта из файла или базы: все три поля целиком, иначе null.
  function cleanCalcSettings(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const { maxMoves, runs, formula } = raw;
    if (!Number.isInteger(maxMoves) || maxMoves < 1 || maxMoves > 30) return null;
    if (!isNumber(runs) || runs <= 0) return null;
    if (!formula || typeof formula !== 'object') return null;
    const clean = {};
    for (const cls of CLASSES) {
      const f = formula[cls];
      if (!f || !isNumber(f.bm) || !isNumber(f.hp)) return null;
      clean[cls] = { bm: f.bm, hp: f.hp };
    }
    return { maxMoves, runs, formula: clean };
  }

  function checkTitleDocs(docs, where) {
    if (!Array.isArray(docs)) return `${where}: нет списка тайтлов.`;
    for (let i = 0; i < docs.length; i += 1) {
      const d = docs[i];
      const label = `${where}, тайтл №${i + 1}`;
      if (!d || typeof d !== 'object' || !isText(d.id)) return `${label}: нет id.`;
      if (typeof d.title !== 'string') return `${label}: нет названия.`;
      if (!Array.isArray(d.heroes)) return `${label} «${d.title}»: нет списка героев.`;
      const bad = d.heroes.findIndex((h) => !h || !isText(h.name) || !RANKS.includes(h.rank) || !CLASSES.includes(h.cls) || !isNumber(h.bm) || !isNumber(h.hp));
      if (bad >= 0) return `${label} «${d.title}»: герой №${bad + 1} записан не так, как в базе.`;
    }
    return '';
  }

  const copyDoc = (d) => ({ id: d.id, title: d.title, heroes: d.heroes.map((h) => ({ ...h })) });

  // Разбор файла для «Восстановить из файла»: выгрузка страницы (animatrix-data.json) или сборка сайта (data.json).
  // Ничего не пишет; при любой ошибке возвращает { error } и база остаётся как есть.
  function parseBackupFile(text) {
    let data;
    try { data = JSON.parse(text); } catch (e) { return { error: 'Файл повреждён или это не JSON. В базу ничего не записано.' }; }
    if (!data || typeof data !== 'object' || Array.isArray(data) || !Array.isArray(data.titles)) {
      return { error: 'Это не файл базы AniMatrix: в нём нет списка тайтлов. В базу ничего не записано.' };
    }
    const fail = (message) => ({ error: `Файл не похож на базу AniMatrix. ${message} В базу ничего не записано.` });
    const titleError = checkTitleDocs(data.titles, 'Тайтлы');
    if (titleError) return fail(titleError);
    if (data.seasons !== undefined && !Array.isArray(data.seasons)) return fail('Сезоны записаны не списком.');
    if (data.records !== undefined && !Array.isArray(data.records)) return fail('Рекорды записаны не списком.');

    const titles = data.titles.map((d) => {
      const doc = copyDoc(d);
      // null — «без даты» на странице, его тоже надо вернуть как есть.
      if ((typeof d.addedAt === 'string' && d.addedAt) || d.addedAt === null) doc.addedAt = d.addedAt;
      if (isNumber(d.position)) doc.position = d.position;
      return doc;
    });

    const seasons = [];
    for (let i = 0; i < (data.seasons || []).length; i += 1) {
      const s = data.seasons[i];
      if (!s || typeof s !== 'object' || !isText(s.id)) return fail(`Сезон №${i + 1}: нет id.`);
      const docsError = checkTitleDocs(s.docs, `Сезон «${s.name || s.id}»`);
      if (docsError) return fail(docsError);
      const { id, docs, ...meta } = s;
      seasons.push({ id, meta, docs: docs.map(copyDoc) });
    }

    const records = [];
    for (let i = 0; i < (data.records || []).length; i += 1) {
      const r = data.records[i];
      if (!r || typeof r !== 'object' || !isText(r.id)) return fail(`Рекорды, список №${i + 1}: нет id.`);
      if (!Array.isArray(r.rows)) return fail(`Рекорды «${r.title || r.id}»: нет строк с игроками.`);
      const { id, ...doc } = r;
      records.push({ id, doc });
    }

    // Журнал переименований (tickets/rename-title.md): в выгрузке страницы — список, в data.json сайта — карта кодов, её не берём.
    const renames = [];
    for (let i = 0; i < (Array.isArray(data.renames) ? data.renames.length : 0); i += 1) {
      const r = data.renames[i];
      if (!r || typeof r !== 'object' || !isText(r.id) || !isText(r.from) || !isText(r.to)) return fail(`Переименование №${i + 1}: нет id или адресов героя.`);
      renames.push({ id: r.id, doc: { from: r.from, to: r.to, at: typeof r.at === 'string' ? r.at : '' } });
    }

    const settings = cleanCalcSettings(data.settings);
    const kind = Array.isArray(data.records) || !data.results ? 'page' : 'site';
    const missing = [];
    if (!Array.isArray(data.seasons)) missing.push('сезоны');
    if (!Array.isArray(data.records)) missing.push('рекорды');
    if (!settings) missing.push('настройки расчёта');
    if (titles.length && !titles.some((t) => 'addedAt' in t || isNumber(t.position))) missing.push('даты и порядок тайтлов');
    return {
      kind,
      savedAt: (typeof data.savedAt === 'string' && data.savedAt) || (typeof data.builtAt === 'string' && data.builtAt) || '',
      titles,
      seasons,
      records,
      renames,
      settings,
      missing,
      heroCount: titles.reduce((sum, t) => sum + t.heroes.length, 0),
    };
  }

  // ---------- Статистика ----------

  // Девять рангов в одной полосе не различить по цвету, поэтому ранги сведены в пять ступеней.
  const STAT_TIERS = [
    { label: 'SS–SSS', ranks: ['SSS', 'SS'] },
    { label: 'S', ranks: ['S'] },
    { label: 'B–A', ranks: ['A', 'B'] },
    { label: 'D–C', ranks: ['C', 'D'] },
    { label: 'F–E', ranks: ['E', 'F'] },
  ];
  const ELITE_RANKS = ['SSS', 'SS', 'S'];
  // У тайтла из пары карт доля сильных рангов ничего не значит, поэтому такие идут отдельно.
  const STAT_MIN_TITLE = 20;

  const percentText = (share) => `${(share * 100).toFixed(1)}%`;

  // График не фильтруется по своему же признаку: иначе у выбранного ранга был бы один столбец на 100%.
  function statsFor(heroes, filter) {
    const { rank = '', cls = '', title = '', events = true } = filter || {};
    const titleOf = (h) => h.title || NO_TITLE;
    const pool = events ? heroes : heroes.filter((h) => !h.event);
    const pick = (...skip) => pool.filter((h) => (skip.includes('rank') || !rank || h.rank === rank)
      && (skip.includes('cls') || !cls || h.cls === cls)
      && (skip.includes('title') || !title || titleOf(h) === title));
    const tally = (list, keyOf, keys) => {
      const counts = new Map((keys || []).map((k) => [k, 0]));
      list.forEach((h) => counts.set(keyOf(h), (counts.get(keyOf(h)) || 0) + 1));
      return [...counts].map(([key, count]) => ({ key, count, share: list.length ? count / list.length : 0 }));
    };
    const byCount = (a, b) => (b.count - a.count) || String(a.key).localeCompare(String(b.key), 'ru');
    const chosen = pick();

    const inTitle = pick('rank', 'cls');
    const grid = RANKS.map((r) => {
      const inRank = inTitle.filter((h) => h.rank === r);
      return { rank: r, total: inRank.length, cells: tally(inRank, (h) => h.cls, CLASSES).map((c) => ({ cls: c.key, count: c.count, share: c.share })) };
    });

    const inClass = pick('rank', 'title');
    const tiers = [...new Set(inClass.map(titleOf))].map((name) => {
      const own = inClass.filter((h) => titleOf(h) === name);
      const eliteCount = own.filter((h) => ELITE_RANKS.includes(h.rank)).length;
      return {
        title: name,
        total: own.length,
        counts: STAT_TIERS.map((tier) => own.filter((h) => tier.ranks.includes(h.rank)).length),
        eliteCount,
        elite: eliteCount / own.length,
        small: own.length < STAT_MIN_TITLE,
      };
    }).sort((a, b) => (a.small - b.small) || (a.small ? 0 : b.elite - a.elite) || (b.total - a.total) || a.title.localeCompare(b.title, 'ru'));

    const topOf = (list, field) => {
      const value = Math.max(...list.map((h) => h[field]));
      return { value, names: [...new Set(list.filter((h) => h[field] === value).map((h) => h.name))] };
    };
    const records = RANKS.map((r) => {
      const inRank = chosen.filter((h) => h.rank === r);
      return inRank.length ? { rank: r, bm: topOf(inRank, 'bm'), hp: topOf(inRank, 'hp') } : null;
    }).filter(Boolean);

    const scopeOf = (...parts) => parts.filter(Boolean).join(' · ') || 'Все карты';
    const rankLabel = rank ? `${rank}-ранг` : '';
    const scopes = {
      ranks: scopeOf(cls, title),
      classes: scopeOf(rankLabel, title),
      titles: scopeOf(rankLabel, cls),
      grid: scopeOf(title),
      tiers: scopeOf(cls),
      records: scopeOf(rankLabel, cls, title),
      skins: scopeOf(rankLabel, cls, title),
      events: scopeOf(rankLabel, cls, title),
    };

    return {
      filter: { rank, cls, title, events },
      scopes,
      total: chosen.length,
      titleCount: new Set(chosen.map(titleOf)).size,
      skins: chosen.filter((h) => h.skin).length,
      events: chosen.filter((h) => h.event).length,
      ranks: tally(pick('rank'), (h) => h.rank, RANKS),
      classes: tally(pick('cls'), (h) => h.cls, CLASSES),
      titles: tally(pick('title'), titleOf).sort(byCount),
      grid,
      gridMax: Math.max(0, ...grid.flatMap((row) => row.cells.map((c) => c.share))),
      tiers,
      best: tiers.find((t) => !t.small && t.eliteCount > 0) || null,
      records,
      skinTitles: tally(chosen.filter((h) => h.skin), titleOf).sort(byCount),
      eventTitles: tally(chosen.filter((h) => h.event), titleOf).sort(byCount),
    };
  }

  const firstName = (names) => (names.length > 1 ? `${names[0]} +${names.length - 1}` : names[0]);

  // Те же данные таблицами: для статьи Telegram и для просмотра значений без наведения.
  function statsSections(stats) {
    const shareRows = (list, name) => list.map((r) => [name ? name(r.key) : r.key, groupNumber(r.count), percentText(r.share)]);
    const iconName = (c) => `${CLASS_ICONS[c]} ${c}`;
    const sections = [
      { id: 'ranks', title: 'Карты по рангам', head: ['Ранг', 'Карт', 'Доля'], rows: shareRows(stats.ranks) },
      { id: 'classes', title: 'Карты по классам', head: ['Класс', 'Карт', 'Доля'], rows: shareRows(stats.classes, iconName) },
      {
        id: 'grid',
        title: 'Классы внутри рангов',
        head: ['Ранг', ...CLASSES.map(iconName), 'Всего'],
        rows: stats.grid.map((row) => [row.rank, ...row.cells.map((c) => `${groupNumber(c.count)} (${percentText(c.share)})`), groupNumber(row.total)]),
      },
      { id: 'titles', title: 'Карты по аниме', head: ['Аниме', 'Карт', 'Доля'], rows: shareRows(stats.titles) },
      {
        id: 'tiers',
        title: 'Ранги внутри аниме',
        head: ['Аниме', ...STAT_TIERS.map((t) => t.label), 'S и выше'],
        rows: stats.tiers.map((t) => [t.title, ...t.counts.map(groupNumber), percentText(t.elite)]),
      },
      {
        id: 'records',
        title: 'Рекорды рангов',
        head: ['Ранг', 'Макс. БМ', 'Герой', 'Макс. ЖВ', 'Герой'],
        rows: stats.records.map((r) => [r.rank, groupNumber(r.bm.value), firstName(r.bm.names), groupNumber(r.hp.value), firstName(r.hp.names)]),
      },
      { id: 'skins', title: 'Скины по аниме', head: ['Аниме', 'Скинов', 'Доля'], rows: shareRows(stats.skinTitles) },
      { id: 'events', title: 'Ивент-карты по аниме', head: ['Аниме', 'Карт', 'Доля'], rows: shareRows(stats.eventTitles) },
    ];
    return sections.filter((s) => s.rows.length).map((s) => ({ ...s, scope: stats.scopes[s.id] }));
  }

  function statsNote(stats, date) {
    const events = stats.filter.events ? 'Ивент-карты учтены' : 'Без ивент-карт';
    return `Карт: ${groupNumber(stats.total)}, обновлено ${date}. ${events}, скин не считается отдельной картой. Элитность аниме: доля карт S-ранга и выше среди аниме от ${STAT_MIN_TITLE} карт.`;
  }

  const STATS_TITLE = 'Статистика карт AniMatrix';
  const sectionCaption = (section) => (!section.scope || section.scope === 'Все карты' ? section.title : `${section.title} · ${section.scope}`);

  function statsTableHtml(section) {
    const row = (cells) => `<tr>${cells.map((c) => `<td>${escapeHtml(c)}</td>`).join('')}</tr>`;
    return `<table><caption>${escapeHtml(sectionCaption(section))}</caption><tbody>${[section.head, ...section.rows].map(row).join('')}</tbody></table>`;
  }

  // Разметка статьи такая же, как у топов: редактор Telegram убирает классы и стили.
  function statsHtml(sections, note, collapsible, title) {
    const tables = sections.map((section) => (collapsible
      ? `<details><summary>${escapeHtml(section.title)}</summary>${statsTableHtml(section)}</details>`
      : `<h2>${escapeHtml(section.title)}</h2>${statsTableHtml(section)}`));
    return `<h1>${escapeHtml(title || STATS_TITLE)}</h1>${note ? `<p>${escapeHtml(note)}</p>` : ''}${tables.join('')}`;
  }

  function statsText(sections, note, title) {
    const blocks = sections.map((section) => [sectionCaption(section), section.head.join(' | '), ...section.rows.map((r) => r.join(' | '))].join('\n'));
    return [title || STATS_TITLE, ...(note ? [note] : []), ...blocks].join('\n\n');
  }

  // ---------- «⚔️ Подбор на бой» (tickets/battle-picker.md) ----------
  // Модель боя — та же (duel с кубиками по зерну, как createPairRates); всё с навыками: без навыков разные классы
  // сравнивать нельзя (systems/class-balance.md). Уровни — только в дуэли и в «с твоей прокачкой» Штурма.

  // Соперники ранга: герои без ивент-карт; «со скинами» — у кого скин есть, вместо героя его версия со скином.
  function squadPool(heroes, rank, withSkins) {
    return numberedHeroes((heroes || []).filter((h) => h.rank === rank)).map((h) => (withSkins && h.skin ? skinVersion(h) : h));
  }
  const pickBase = (h) => h.baseKey || h.key;

  // Грубый проход по всем парам укладывается в бюджет боёв на ранг; лучших потом пересчитывает точнее.
  const PICK = { budget: 1500000, minRuns: 8, maxRuns: 1000, fineTop: 6, fineRuns: 200 };
  function pickRuns(size, o) {
    const p = { ...PICK, ...(o || {}) };
    const pairs = size * (size - 1);
    return pairs ? Math.max(p.minRuns, Math.min(p.maxRuns, Math.floor(p.budget / pairs))) : p.maxRuns;
  }

  // Шанс A при нападении на B — те же ключ и зерно, что у createPairRates: при равном числе боёв числа совпадают с карточкой.
  // Без общего кэша: в F больше 300 тысяч пар.
  function seededRate(a, b, runs, maxMoves, rules = CURRENT_RULES) {
    const key = pairKey(a, b, runs, maxMoves, rules);
    return duel(a, b, runs, { maxMoves, rules, dice: seededDice(hashString(key)) });
  }

  const pickNow = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

  // Счёт порциями: каждый кандидат против всех соперников, кроме себя (и своей версии со скином); обе стороны нападают
  // по очереди, шанс = (нападение + защита) / 2 — как «Все классы» в карточке. candidates === rivals — круговой турнир,
  // каждая пара считается один раз на обе строки. step(ms) считает до ms миллисекунд и возвращает долю готового.
  // opts.reuse — готовый круговой job того же размера (ранг без скинов): пары, где оба героя те же, берутся из него —
  // так «со скинами» на A–F (там 0–1 скин) почти не считается. opts.memo — Map точного прохода, общая для режимов.
  function createPickJob(candidates, rivals, opts) {
    const o = { ...PICK, maxMoves: DEFAULTS.maxMoves, rules: CURRENT_RULES, ...(opts || {}) };
    const runs = o.runs || pickRuns(rivals.length, o);
    const roundRobin = candidates === rivals;
    const n = candidates.length;
    const reuse = roundRobin && o.reuse && o.reuse.matrix && o.reuse.pool.length === n && o.reuse.runs === runs ? o.reuse : null;
    const matrix = roundRobin ? new Float32Array(n * n) : null;
    const same = reuse ? candidates.map((h, k) => h === reuse.pool[k]) : null;
    const memo = o.memo || null;
    const rate = (a, b, r) => {
      if (!memo) return seededRate(a, b, r, o.maxMoves, o.rules);
      const key = pairKey(a, b, r, o.maxMoves, o.rules);
      let x = memo.get(key);
      if (x === undefined) { x = seededRate(a, b, r, o.maxMoves, o.rules); memo.set(key, x); }
      return x;
    };
    const atk = new Float64Array(n);
    const def = new Float64Array(n);
    const atkN = new Uint32Array(n);
    const defN = new Uint32Array(n);
    const fineTop = runs < o.fineRuns ? Math.min(o.fineTop, n) : 0;
    const kept = same ? same.filter(Boolean).length : 0;
    const coarseWork = roundRobin ? (n * (n - 1) - kept * (kept - 1)) * runs + kept * (kept - 1) * (runs / 50) : 2 * n * rivals.length * runs;
    const fineWork = 2 * fineTop * rivals.length * o.fineRuns;
    const job = { runs, fineRuns: o.fineRuns, done: false, share: 0, rows: null, ms: 0, pool: rivals, matrix };
    let i = 0;
    let j = 0;
    let work = 0;
    let fine = null; // [{ k, atk, def, atkN, defN }] — лучшие после грубого прохода
    let fi = 0;
    let fj = 0;
    const row = (k) => {
      const a = atkN[k] ? atk[k] / atkN[k] : 0;
      const d = defN[k] ? def[k] / defN[k] : 0;
      return { hero: candidates[k], atk: a, def: d, wins: (a + d) / 2, fine: false, count: atkN[k] };
    };
    const finish = () => {
      const rows = candidates.map((_, k) => row(k));
      (fine || []).forEach((f) => {
        if (!f.atkN) return;
        Object.assign(rows[f.k], { atk: f.atk / f.atkN, def: f.def / f.defN, fine: true });
        rows[f.k].wins = (rows[f.k].atk + rows[f.k].def) / 2;
      });
      job.rows = rows.filter((r) => r.count).sort((x, y) => (y.fine - x.fine) || (y.wins - x.wins));
      job.done = true;
      job.share = 1;
    };
    job.step = (ms) => {
      if (job.done) return 1;
      const started = pickNow();
      const limit = ms === undefined ? Infinity : ms;
      while (pickNow() - started < limit) {
        if (!fine) {
          if (i >= n) {
            const order = candidates.map((_, k) => k).filter((k) => atkN[k]).sort((x, y) => row(y).wins - row(x).wins);
            fine = order.slice(0, fineTop).map((k) => ({ k, atk: 0, def: 0, atkN: 0, defN: 0 }));
            continue;
          }
          const c = candidates[i];
          const r = rivals[j];
          const got = !roundRobin && j === 0 && o.known ? o.known(c, runs) : null;
          if (got) {
            atk[i] = got.atk; def[i] = got.def; atkN[i] = got.count; defN[i] = got.count;
            work += 2 * rivals.length * runs;
            j = 0; i += 1;
            continue;
          }
          if (pickBase(c) !== pickBase(r)) {
            if (roundRobin) {
              const old = reuse && same[i] && same[j];
              const x = old ? reuse.matrix[i * n + j] : seededRate(c, r, runs, o.maxMoves, o.rules);
              matrix[i * n + j] = x;
              atk[i] += x; atkN[i] += 1;
              def[j] += 1 - x; defN[j] += 1;
              work += old ? runs / 50 : runs;
            } else {
              atk[i] += seededRate(c, r, runs, o.maxMoves, o.rules); atkN[i] += 1;
              def[i] += 1 - seededRate(r, c, runs, o.maxMoves, o.rules); defN[i] += 1;
              work += 2 * runs;
            }
          }
          j += 1;
          if (j >= rivals.length) { j = 0; i += 1; }
        } else {
          if (fi >= fine.length) { finish(); break; }
          const f = fine[fi];
          const c = candidates[f.k];
          const r = rivals[fj];
          if (pickBase(c) !== pickBase(r)) {
            f.atk += rate(c, r, o.fineRuns); f.atkN += 1;
            f.def += 1 - rate(r, c, o.fineRuns); f.defN += 1;
            work += 2 * o.fineRuns;
          }
          fj += 1;
          if (fj >= rivals.length) { fj = 0; fi += 1; }
        }
      }
      job.ms += pickNow() - started;
      if (!job.done) job.share = Math.min(0.99, work / Math.max(1, coarseWork + fineWork));
      return job.share;
    };
    // Грубые суммы кандидата кругового job — для opts.known другого job с теми же соперниками и числом боёв.
    const index = new Map(candidates.map((h, k) => [h, k]));
    job.coarseOf = (hero, r) => {
      const k = index.get(hero);
      if (!roundRobin || !fine || k === undefined || r !== runs || !atkN[k]) return null;
      return { atk: atk[k], def: def[k], count: atkN[k] };
    };
    return job;
  }

  // «⚠️ силён только со скином»: в первых count со скинами, а без скинов в первых count его нет.
  function skinOnlyStrong(withSkins, without, count) {
    const plain = new Set((without || []).slice(0, count).map((r) => pickBase(r.hero)));
    return new Set((withSkins || []).slice(0, count).map((r) => pickBase(r.hero)).filter((k) => !plain.has(k)));
  }

  // Герой на уровне: база × levelFactor, как в «Сравнении». Ключ свой — чтобы не путать с героем 1 уровня.
  function leveledHero(hero, level, hasSkin) {
    const lv = Math.max(1, Math.floor(Number(level) || 1));
    const f = levelFactor(lv, !!hasSkin);
    const bm = (hero.baseBm || hero.bm) * f;
    const hp = (hero.baseHp || hero.hp) * f;
    return { ...hero, bm, hp, level: lv, skinOn: !!hasSkin, baseKey: hero.baseKey || hero.key, key: `${hero.baseKey || hero.key}@${lv}${hasSkin ? '*' : ''}` };
  }

  // Уровни своих карт из cards.json: код героя → { level, skin }. У одной карты несколько записей — берётся старший уровень.
  function cardLevels(data, id) {
    const out = new Map();
    cardOwned(data, id).forEach(([code, skin, level]) => {
      const lv = Math.max(1, Math.floor(Number(level) || 0)) || 1;
      const known = Number(level) >= 1;
      const prev = out.get(code);
      out.set(code, {
        level: Math.max(prev ? prev.level : 1, lv),
        known: (prev && prev.known) || known,
        skin: (prev && prev.skin) || !!skin,
      });
    });
    return out;
  }

  // ---------- Уровни игрока и «уровень соперников» (tickets/battle-rules-v2.md, план «Подбора») ----------

  // Типичный уровень ранга по картам, которые видел бот: по каждому игроку и коду — старший известный уровень (≥ 1),
  // q-й процентиль методом ближайшего ранга (sorted[ceil(q·n) − 1]). Ранга без данных — 1. Ранг кода — из heroes.
  function rankLevels(cards, heroes, q = 0.75) {
    const rankOf = new Map((heroes || []).map((h) => [heroCode(h), h.rank]));
    const byRank = new Map(RANKS.map((r) => [r, []]));
    const owners = cards && cards.owners && typeof cards.owners === 'object' ? cards.owners : {};
    Object.keys(owners).forEach((id) => {
      cardLevels(cards, id).forEach((x, code) => {
        const rank = rankOf.get(code);
        if (x.known && byRank.has(rank)) byRank.get(rank).push(x.level);
      });
    });
    const out = {};
    byRank.forEach((list, rank) => {
      const sorted = list.sort((a, b) => a - b);
      out[rank] = sorted.length ? sorted[Math.max(0, Math.ceil(q * sorted.length) - 1)] : 1;
    });
    return out;
  }

  const LEVEL_MAX = 99;
  const cleanLevel = (v) => Math.max(1, Math.min(LEVEL_MAX, Math.floor(Number(v) || 1)));

  // Уровни, введённые игроком, для облака Telegram: «код:уровень» через запятую, по коду.
  const packLevels = (levels) => Object.keys(levels || {}).filter((c) => /^[0-9a-z]+$/.test(c) && Number(levels[c]) >= 1).sort()
    .map((c) => `${c}:${cleanLevel(levels[c])}`).join(',');
  function unpackLevels(text) {
    const out = {};
    String(text || '').split(',').forEach((part) => {
      const m = part.trim().match(/^([0-9a-z]+):(\d{1,3})$/);
      if (m && Number(m[2]) >= 1) out[m[1]] = cleanLevel(m[2]);
    });
    return out;
  }
  // Старое хранилище браузера (адрес героя → уровень) — в коды.
  function levelsFromIds(old) {
    const out = {};
    Object.keys(old || {}).forEach((id) => {
      const lv = cleanLevel(old[id]);
      if (lv > 1) { const code = codeOfId(id); out[code] = Math.max(out[code] || 1, lv); }
    });
    return out;
  }
  // Переименования (tickets/rename-title.md): уровень переезжает к новому коду; оба есть — старший.
  function renameLevels(levels, map) {
    const next = {};
    let changed = false;
    Object.keys(levels || {}).forEach((code) => {
      const to = hasOwn(map || {}, code) ? map[code] : code;
      if (to !== code) changed = true;
      next[to] = Math.max(next[to] || 1, cleanLevel(levels[code]));
    });
    return { levels: next, changed };
  }

  // Уровень своей карты: введённый игроком → из cards.json (бот видел) → 1.
  function myHeroLevel(code, own, fromCards) {
    if (own && Number(own[code]) >= 1) return { level: cleanLevel(own[code]), from: 'own' };
    const known = fromCards && fromCards.get(code);
    if (known && known.known) return { level: known.level, from: 'cards' };
    return { level: 1, from: '' };
  }

  // Пустые поля не перекрывают умолчания createPickJob.
  const pickOpts = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null));

  // «⚔ Твой на сегодня»: свои герои ранга со своими уровнями против всех героев ранга на уровне соперников.
  // pool — squadPool ранга (скин — версия skinVersion), base — герой по ключу (для статов без скина).
  // level(h) и skin(h) — уровень и скин своей карты.
  function todayPick(owned, pool, opts) {
    const o = opts || {};
    const byKey = new Map((o.heroes || pool).map((h) => [h.key, h]));
    const base = (h) => byKey.get(h.baseKey || h.key) || h;
    const rivals = pool.map((h) => leveledHero(base(h), o.oppLevel || 1, !!h.isSkin));
    const cands = owned.map((h) => leveledHero(h, o.level ? o.level(h) : 1, o.skin ? !!o.skin(h) && !!h.skin : false));
    const job = createPickJob(cands, rivals, pickOpts({ runs: o.runs, fineTop: o.fineTop || 3, memo: o.memo, maxMoves: o.maxMoves, rules: o.rules }));
    job.oppLevel = o.oppLevel || 1;
    return job;
  }

  // ⚔ без уровней (tickets/battle-rules-v2.md, «Нули в ⚔»): герой без уровня (ни введённого, ни из карт) — на ур. 1 против
  // соперников типичного уровня, шанс 0 % — это не сила, а незнание. Лучший ⚔ — первый с известным уровнем; нет такого — null.
  const todayBest = (rows, known) => (rows || []).find((r) => known(r.hero)) || null;
  // «Где тебе проще»: только ранги, где у ⚔ есть герой с известным уровнем; от лёгкого к трудному.
  const easyOrder = (items) => (items || []).filter((x) => x && x.known).sort((a, b) => b.wins - a.wins);

  // «🧩 Дуэль» — три списка против одного соперника: 🌟 все герои на его уровне, 🎯 твои на его уровне, ⚔ твои со своими уровнями.
  // Нет своих — 🎯 и ⚔ null. o.best — готовый 🌟 того же соперника (от твоих уровней он не зависит).
  function duelPicks(heroes, owned, opp, opts) {
    const o = opts || {};
    const job = (list) => createPickJob(list, [opp], pickOpts({ maxMoves: o.maxMoves, rules: o.rules, runs: o.runs || 300, fineTop: o.fineTop || 5, fineRuns: o.fineRuns || 2000 }));
    const at = (list, lv) => list.map((h) => leveledHero(h, lv(h), false));
    const mine = owned || [];
    return {
      best: o.best || job(at(heroes, () => opp.level || 1)),
      equal: mine.length ? job(at(mine, () => opp.level || 1)) : null,
      today: mine.length ? job(mine.map((h) => leveledHero(h, o.level ? o.level(h) : 1, o.skin ? !!o.skin(h) && !!h.skin : false))) : null,
    };
  }

  // Героический Штурм: навыки не работают, удар — БМ × 70–100 % (со слов владельца, 2026-11-09).
  function stormDamage(hero, level, hasSkin) {
    const max = (hero.baseBm || hero.bm) * levelFactor(Math.max(1, Math.floor(Number(level) || 1)), !!hasSkin);
    return { min: max * 0.7, avg: max * 0.85, max };
  }

  // Все герои ранга (и ивент-карты) по урону за удар на 1 уровне; «со скинами» — у кого скин есть, ×1,15.
  function stormTop(heroes, rank, withSkins) {
    return (heroes || []).filter((h) => h.rank === rank)
      .map((h) => ({ hero: h, skin: !!(withSkins && h.skin), ...stormDamage(h, 1, withSkins && h.skin) }))
      .sort((a, b) => (b.max - a.max) || String(a.hero.name).localeCompare(String(b.hero.name), 'ru'));
  }

  // Баннеры игроков из profiles.json (profileMap) → { ID: { video, poster } } (tickets/banners-all.md): файлы banners/<ID>.mp4|jpg
  // в медиа, ?v=<версия> — замена баннера обходит кэш. Видео только у bvid; у фото — одна картинка.
  function bannersOf(profiles, mediaBase) {
    const out = {};
    if (!profiles || !profiles.forEach) return out;
    profiles.forEach((p, id) => {
      if (!p || !p.banner || !/^\d+$/.test(String(id))) return;
      out[id] = { video: p.bvid ? `${mediaBase}banners/${id}.mp4?v=${p.banner}` : '', poster: `${mediaBase}banners/${id}.jpg?v=${p.banner}` };
    });
    return out;
  }
  // Баннер в профиле (tickets/banner-owner.md): только у ID из списка. key — 'id:123…'. Видео нет — одна картинка.
  function bannerFor(banners, key) {
    const id = typeof key === 'string' && key.startsWith('id:') ? key.slice(3) : '';
    const b = id && banners && Object.prototype.hasOwnProperty.call(banners, id) ? banners[id] : null;
    return b && (b.video || b.poster) ? { id, video: b.video || '', poster: b.poster || '' } : null;
  }

  // ---------- Календарь событий (events.json пишет бот командами админа, tickets/events-calendar.md) ----------
  // Даты в данных — строки 'ГГГГ-ММ-ДД' по Москве (UTC+3 круглый год). «Сегодня» считается по МСК, не по часам телефона.
  const CAL_MSK = 3 * 3600 * 1000;
  const CAL_DAY = 86400 * 1000;
  const CAL_KINDS = { bot: 'событие бота', season: 'сезон', market: 'чёрный рынок', ours: 'наше' };
  const CAL_MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
  const CAL_WEEK = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
  const CAL_SOON = 60;   // «Скоро» — на столько дней вперёд
  const CAL_PAST = 30;   // «Прошло» — за столько дней назад
  const CAL_TEXT_MAX = 500;
  const CAL_TITLE_MAX = 80;
  const CAL_EVERY_MAX = 366;

  const calIso = (y, m, d) => `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const calDate = (s) => { const [y, m, d] = String(s).split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
  const calValid = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && calIso(calDate(s).getUTCFullYear(), calDate(s).getUTCMonth() + 1, calDate(s).getUTCDate()) === s;
  // Сегодня по Москве для момента ms.
  const calToday = (ms) => new Date(Number(ms) + CAL_MSK).toISOString().slice(0, 10);
  const calAdd = (s, days) => new Date(calDate(s).getTime() + days * CAL_DAY).toISOString().slice(0, 10);
  const calDiff = (a, b) => Math.round((calDate(b) - calDate(a)) / CAL_DAY); // дней от a до b
  const calWeekday = (s) => CAL_WEEK[calDate(s).getUTCDay()];
  // Минуты от полуночи по Москве.
  const calNowMin = (ms) => { const d = new Date(Number(ms) + CAL_MSK); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
  const calTimeMin = (t) => { const m = /^(\d{2}):(\d{2})$/.exec(t || ''); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };

  // Вид по названию: «сезон» → season, «рынок» → market, иначе событие бота. «наш» задаётся явно.
  function calKindOf(title) {
    const t = String(title || '').toLowerCase();
    if (/сезон/.test(t)) return 'season';
    if (/рын(ок|к)/.test(t)) return 'market';
    return 'bot';
  }

  // «15–21 ноября», «30 ноября – 6 декабря», «1 декабря» (+ ', вт' — withDay).
  function calRangeText(start, end, withDay = true) {
    const a = calDate(start);
    const b = calDate(end || start);
    const day = (d) => `${d.getUTCDate()} ${CAL_MONTHS[d.getUTCMonth()]}`;
    const years = a.getUTCFullYear() !== b.getUTCFullYear();
    if (start === (end || start)) return withDay ? `${day(a)}, ${calWeekday(start)}` : day(a);
    let text;
    if (years) text = `${day(a)} ${a.getUTCFullYear()} – ${day(b)} ${b.getUTCFullYear()}`;
    else if (a.getUTCMonth() === b.getUTCMonth()) text = `${a.getUTCDate()}–${day(b)}`;
    else text = `${day(a)} – ${day(b)}`;
    return withDay ? `${text}, ${calWeekday(start)}–${calWeekday(end)}` : text;
  }

  // Строка команды /event_add (без самой команды): первая строка — даты, повтор, «наш» и название; дальше — описание.
  // Год без указания — тот, при котором дата ближе всего к сегодняшней по МСК (01.09 в ноябре — этот год, 15.01 в ноябре — следующий).
  // Ответ: { event: { kind, title, start, end, time, every, text } } или { error: 'date' | 'title' | 'range' | 'every' }.
  function parseCalendarLine(text, nowMs) {
    const lines = String(text || '').replace(/\r/g, '').split('\n');
    let head = (lines.shift() || '').trim();
    const body = lines.join('\n').trim().slice(0, CAL_TEXT_MAX);
    const dm = /^(\d{1,2})\.(\d{1,2})(?:\.(\d{4}))?(?:\s+(\d{1,2})[:.](\d{2}))?(?:\s*[-–—]\s*(\d{1,2})\.(\d{1,2})(?:\.(\d{4}))?)?(?=\s|$)/.exec(head);
    if (!dm) return { error: 'date' };
    head = head.slice(dm[0].length).trim();
    const today = calToday(nowMs);
    const make = (d, m, y) => { const s = calIso(y, m, d); return calValid(s) ? s : null; };
    let start;
    if (dm[3]) start = make(+dm[1], +dm[2], +dm[3]);
    else {
      const y = Number(today.slice(0, 4));
      const near = [y - 1, y, y + 1].map((yy) => make(+dm[1], +dm[2], yy)).filter(Boolean);
      start = near.sort((p, q) => Math.abs(calDiff(today, p)) - Math.abs(calDiff(today, q)))[0] || null;
    }
    if (!start) return { error: 'date' };
    let time = null;
    if (dm[4] !== undefined) {
      if (+dm[4] > 23 || +dm[5] > 59) return { error: 'date' };
      time = `${String(+dm[4]).padStart(2, '0')}:${dm[5]}`;
    }
    let end = start;
    if (dm[6]) {
      const sy = Number(start.slice(0, 4));
      end = dm[8] ? make(+dm[6], +dm[7], +dm[8]) : make(+dm[6], +dm[7], sy);
      if (end && !dm[8] && end < start) end = make(+dm[6], +dm[7], sy + 1); // 30.12–05.01
      if (!end) return { error: 'date' };
      if (end < start || calDiff(start, end) > CAL_EVERY_MAX) return { error: 'range' };
    }
    let every = null;
    let kind = '';
    for (let changed = true; changed;) {
      changed = false;
      const ev = /^кажд(?:ые|ый|ую)\s+(?:(\d{1,3})\s+)?(дн(?:я|ей)|день|недел[июь]|неделю)(?=\s|$)/i.exec(head);
      if (ev) {
        const n = ev[1] ? Number(ev[1]) : 1;
        every = /^недел/i.test(ev[2]) ? n * 7 : n;
        head = head.slice(ev[0].length).trim();
        changed = true;
        if (!every || every > CAL_EVERY_MAX || every <= calDiff(start, end)) return { error: 'every' };
      }
      const ours = /^наш[аеи]?(?=\s|$)/i.exec(head);
      if (ours) { kind = 'ours'; head = head.slice(ours[0].length).trim(); changed = true; }
    }
    const title = head.replace(/\s+/g, ' ').trim().slice(0, CAL_TITLE_MAX);
    if (!title) return { error: 'title' };
    return { event: { kind: kind || calKindOf(title), title, start, end, time, every, text: body } };
  }

  // Записи файла: только целые, с верными датами. Порядок — как в файле.
  function calendarEvents(file) {
    const list = file && Array.isArray(file.events) ? file.events : [];
    return list.filter((e) => e && typeof e.title === 'string' && e.title && calValid(e.start) && (!e.end || (calValid(e.end) && e.end >= e.start)))
      .map((e) => ({
        id: String(e.id || ''), kind: CAL_KINDS[e.kind] ? e.kind : 'bot', title: e.title, start: e.start, end: e.end || e.start,
        time: calTimeMin(e.time) === null ? null : e.time, every: Number(e.every) > 0 ? Math.floor(Number(e.every)) : null, text: typeof e.text === 'string' ? e.text : '',
      }));
  }

  // Даты события, пересекающие окно [from, to]: повтор (every) разворачивается от первой даты.
  function calOccurrences(ev, from, to) {
    const len = calDiff(ev.start, ev.end);
    if (!ev.every) return ev.end >= from && ev.start <= to ? [{ start: ev.start, end: ev.end }] : [];
    const out = [];
    const skip = Math.max(0, Math.floor((calDiff(ev.start, from) - len) / ev.every));
    for (let k = skip; out.length < 200; k += 1) {
      const start = calAdd(ev.start, k * ev.every);
      if (start > to) break;
      const end = calAdd(start, len);
      if (end >= from) out.push({ start, end });
    }
    return out;
  }

  // Подпись к дате: «ещё 3 дня, до сб» / «последний день» / «завтра» / «через 5 дней» / «сегодня в 12:00» / «2 дня назад».
  function calLeftText(item, today, nowMin) {
    if (item.group === 'now') {
      if (item.open) return 'идёт';
      const left = calDiff(today, item.end);
      return left === 0 ? 'последний день' : `ещё ${left} ${plural(left, 'день', 'дня', 'дней')}, до ${calWeekday(item.end)}`;
    }
    if (item.group === 'soon') {
      const d = calDiff(today, item.start);
      if (d === 0) return `сегодня в ${item.time}`;
      return d === 1 ? 'завтра' : `через ${d} ${plural(d, 'день', 'дня', 'дней')}`;
    }
    const ago = calDiff(item.end, today);
    return ago === 1 ? 'вчера' : `${ago} ${plural(ago, 'день', 'дня', 'дней')} назад`;
  }

  // Записи, пересекающие окно [from, to], с группой (now/soon/past) и подписями относительно сегодняшнего дня по МСК.
  // live — contest-live.json: идущий конкурс сам попадает как наш (finished — id завершённых, их нет).
  // order — порядок внесения: сначала файл, потом конкурс.
  function calItems(file, nowMs, from, to, { live = null, finished = [] } = {}) {
    const today = calToday(nowMs);
    const nowMin = calNowMin(nowMs);
    const items = [];
    calendarEvents(file).forEach((ev, order) => {
      calOccurrences(ev, from, to).forEach((o) => {
        const t = calTimeMin(ev.time);
        let group = o.end < today ? 'past' : o.start > today ? 'soon' : 'now';
        if (group === 'now' && o.start === today && t !== null && nowMin < t) group = 'soon'; // начнётся сегодня позже
        items.push({ ...ev, ...o, key: `${ev.id || ev.title}@${o.start}`, group, order });
      });
    });
    const c = live && live.contest;
    if (c && c.name && !(finished || []).includes(c.id)) {
      const start = c.startedAt ? calToday(Number(c.startedAt) * 1000) : today;
      let end = c.endsAt ? calToday(Number(c.endsAt) * 1000) : today;
      if (end < today) end = today;
      if (end >= from && start <= to) items.push({ id: '', kind: 'ours', title: `🎲 ${c.name}`, start, end, time: null, every: null, text: 'Конкурс круток идёт сейчас', key: `live@${c.id}`, group: 'now', open: !c.endsAt, contest: true, order: 1e6 });
    }
    items.forEach((x) => { x.dates = (x.open ? `с ${calRangeText(x.start, x.start, false)}` : calRangeText(x.start, x.end)) + (x.time ? `, ${x.time}` : ''); x.left = calLeftText(x, today, nowMin); });
    return items;
  }

  // Три группы по МСК: «Сейчас идёт» (до конца ближе — выше), «Скоро» (60 дней, ближайшие сверху), «Прошло» (30 дней, свежие сверху).
  function calendarGroups(file, nowMs, opts = {}) {
    const today = calToday(nowMs);
    const items = calItems(file, nowMs, calAdd(today, -CAL_PAST), calAdd(today, CAL_SOON), opts);
    const by = (g) => items.filter((x) => x.group === g);
    const nowList = by('now').sort((a, b) => (!!a.open - !!b.open) || a.end.localeCompare(b.end) || a.title.localeCompare(b.title, 'ru'));
    const soon = by('soon').sort((a, b) => a.start.localeCompare(b.start) || String(a.time || '').localeCompare(String(b.time || '')) || a.title.localeCompare(b.title, 'ru'));
    const past = by('past').sort((a, b) => b.end.localeCompare(a.end) || a.title.localeCompare(b.title, 'ru'));
    return { today, now: nowList, soon, past };
  }

  // Записи одного срока и вида — одна карточка: сверху срок и отсчёт, ниже строки (в порядке внесения).
  // Порядок карточек — как первая запись каждой в переданном списке.
  function calCards(items) {
    const cards = [];
    const byKey = new Map();
    (items || []).forEach((x) => {
      const key = [x.kind, x.start, x.end, x.time || '', x.open ? 'o' : ''].join('|');
      let card = byKey.get(key);
      if (!card) {
        card = { key, kind: x.kind, start: x.start, end: x.end, time: x.time || null, open: !!x.open, group: x.group, dates: x.dates, left: x.left, lines: [] };
        byKey.set(key, card);
        cards.push(card);
      }
      card.lines.push(x);
    });
    cards.forEach((c) => c.lines.sort((a, b) => (a.order - b.order) || a.start.localeCompare(b.start)));
    return cards;
  }

  // ---------- Вид «Месяц» ----------
  const CAL_MONTHS_NOM = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
  const CAL_BACK = 2;    // месяцев назад от текущего
  const CAL_FWD = 3;     // месяцев вперёд
  const CAL_LANES = 3;   // полос в дне, остальное — «+N»
  const CAL_KIND_ORDER = ['bot', 'season', 'market', 'ours'];

  // 'ГГГГ-ММ' ± n месяцев.
  function calMonthShift(ym, n) {
    const [y, m] = String(ym).split('-').map(Number);
    const t = y * 12 + (m - 1) + n;
    return `${String(Math.floor(t / 12)).padStart(4, '0')}-${String((t % 12) + 1).padStart(2, '0')}`;
  }
  // Какие месяцы доступны: два назад, три вперёд от сегодняшнего (по МСК).
  function calMonthRange(nowMs) {
    const cur = calToday(nowMs).slice(0, 7);
    return { cur, min: calMonthShift(cur, -CAL_BACK), max: calMonthShift(cur, CAL_FWD) };
  }
  const calClampMonth = (ym, nowMs) => { const r = calMonthRange(nowMs); return ym < r.min ? r.min : ym > r.max ? r.max : ym; };
  const calMonthTitle = (ym) => `${CAL_MONTHS_NOM[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;

  // Эмодзи в начале названия и остальной текст: «🩸 Героический Штурм: D» → ['🩸', 'Героический Штурм: D'].
  function calSplitTitle(title) {
    const m = /^((?:\p{Extended_Pictographic}|\p{Regional_Indicator})(?:️|‍\p{Extended_Pictographic}|\p{Emoji_Modifier})*)\s*/u.exec(String(title || ''));
    return m ? [m[1], String(title).slice(m[0].length)] : ['', String(title || '')];
  }

  // Сетка месяца Пн–Вс: недели, в каждой — дни и полосы (многодневные — через дни, однодневные — значком в клетке).
  // Полоса разбита по неделям: fromPrev/toNext — продолжение с прошлой / на следующую неделю. lane — строка, 0..CAL_LANES-1;
  // что не влезло — в more дня («+N»). Фон дня — вид, которого в дне больше всего.
  function calMonth(file, nowMs, ym, opts = {}) {
    const today = calToday(nowMs);
    const first = `${ym}-01`;
    const last = calAdd(calAdd(`${calMonthShift(ym, 1)}-01`, 0), -1);
    const gridStart = calAdd(first, -((calDate(first).getUTCDay() + 6) % 7));
    const gridEnd = calAdd(last, 6 - ((calDate(last).getUTCDay() + 6) % 7));
    const items = calItems(file, nowMs, gridStart, gridEnd, opts).sort((a, b) => a.order - b.order || a.start.localeCompare(b.start));
    const weeks = [];
    const total = (calDiff(gridStart, gridEnd) + 1) / 7;
    for (let w = 0; w < total; w += 1) {
      const ws = calAdd(gridStart, w * 7);
      const we = calAdd(ws, 6);
      const days = [];
      for (let i = 0; i < 7; i += 1) {
        const date = calAdd(ws, i);
        days.push({ date, num: calDate(date).getUTCDate(), inMonth: date >= first && date <= last, today: date === today, past: date < today, kind: null, seasonStart: '', more: 0, count: 0 });
      }
      const segs = items.filter((x) => x.end >= ws && x.start <= we).map((x) => {
        const from = x.start < ws ? 0 : calDiff(ws, x.start);
        const to = x.end > we ? 6 : calDiff(ws, x.end);
        const [icon, name] = calSplitTitle(x.title);
        return { item: x, key: x.key, kind: x.kind, title: x.title, icon, name, from, to, span: to - from + 1, fromPrev: x.start < ws, toNext: x.end > we, lane: -1, multi: x.end > x.start };
      });
      // Полосы в порядке: раньше начинается, дольше идёт, раньше внесено; многодневные впереди однодневных.
      segs.sort((a, b) => (b.multi - a.multi) || (a.from - b.from) || (b.span - a.span) || (a.item.order - b.item.order));
      const busy = [];
      segs.forEach((sg) => {
        let lane = 0;
        const free = (l) => { for (let i = sg.from; i <= sg.to; i += 1) if (busy[l] && busy[l][i]) return false; return true; };
        while (!free(lane)) lane += 1;
        sg.lane = lane;
        if (!busy[lane]) busy[lane] = [];
        for (let i = sg.from; i <= sg.to; i += 1) busy[lane][i] = true;
      });
      days.forEach((d, i) => {
        const here = segs.filter((sg) => sg.from <= i && i <= sg.to);
        d.count = here.length;
        d.more = here.filter((sg) => sg.lane >= CAL_LANES).length;
        const tally = {};
        here.forEach((sg) => { tally[sg.kind] = (tally[sg.kind] || 0) + 1; });
        d.kind = CAL_KIND_ORDER.slice().sort((a, b) => (tally[b] || 0) - (tally[a] || 0))[0];
        if (!tally[d.kind]) d.kind = null;
        const ss = here.find((sg) => sg.kind === 'season' && sg.item.start === d.date);
        if (ss) d.seasonStart = ss.icon || '❄️';
      });
      weeks.push({ start: ws, days, segs: segs.filter((sg) => sg.lane < CAL_LANES), lanes: Math.min(CAL_LANES, busy.length) });
    }
    return { ym, title: calMonthTitle(ym), today, weeks, range: calMonthRange(nowMs) };
  }

  // Карточки (по сроку и виду) тех записей, что идут в этот день.
  function calDayCards(file, nowMs, date, opts = {}) {
    const items = calItems(file, nowMs, date, date, opts).sort((a, b) => a.order - b.order || a.start.localeCompare(b.start));
    return calCards(items);
  }

  // Ближайшая дата записи с сегодняшнего дня (идущая или следующая); нет — null. Для /events в боте.
  function calNext(ev, nowMs) {
    const today = calToday(nowMs);
    const occ = calOccurrences(ev, today, ev.every ? calAdd(today, ev.every + calDiff(ev.start, ev.end)) : '9999-12-31');
    return occ[0] || null;
  }

  // Отсчёт до конца идущего конкурса (endsAt — секунды из /contest_end): «3 д 4 ч», «5 ч 12 мин», «12 мин».
  function liveLeftText(endsAt, nowMs) {
    const left = endsAt * 1000 - nowMs;
    if (left <= 0) return 'время вышло, ждём итоги';
    if (left < 60 * 1000) return 'конкурс заканчивается';
    const min = Math.floor(left / 60000);
    const d = Math.floor(min / 1440), h = Math.floor(min / 60) % 24, m = min % 60;
    const parts = d ? [`${d} д`, h ? `${h} ч` : ''] : h ? [`${h} ч`, m ? `${m} мин` : ''] : [`${m} мин`];
    return `до конца: ${parts.filter(Boolean).join(' ')}`;
  }

  // «Сейчас в игре» на главной (tickets/redesign.md, ч.2): строки текста по календарю. Нет файла — null (блока нет).
  // Идущие события (кроме рынка) — по сроку конца; рынок — отдельной строкой; ничего не идёт — ближайшее.
  function gameNowText(file, nowMs) {
    if (!file || !Array.isArray(file.events)) return null;
    const g = calendarGroups(file, nowMs);
    const name = (x) => calSplitTitle(x.title)[1] || x.title;
    const day = (s) => calRangeText(s, s, false);
    const lines = [];
    const ends = new Map();
    g.now.filter((x) => x.kind !== 'market').forEach((x) => {
      if (!ends.has(x.end)) ends.set(x.end, []);
      const list = ends.get(x.end);
      if (!list.includes(name(x))) list.push(name(x));
    });
    if (ends.size) {
      lines.push(`${[...ends].sort((a, b) => a[0].localeCompare(b[0])).map(([end, names]) => `${names.join(', ')} — до ${day(end)}`).join('; ')}.`);
    } else {
      const next = g.soon.find((x) => x.kind !== 'market');
      lines.push(next ? `Сейчас событий нет. Ближайшее — ${name(next)}, с ${day(next.start)}.` : 'Сейчас событий нет.');
    }
    const market = calendarEvents(file).filter((ev) => ev.kind === 'market').map((ev) => calNext(ev, nowMs)).filter(Boolean)
      .sort((a, b) => a.start.localeCompare(b.start))[0];
    if (market) lines.push(market.start <= g.today ? 'Чёрный рынок обновляется сегодня.' : `Чёрный рынок обновится ${day(market.start)}.`);
    return lines;
  }

  // Шаги «С чего начать» (tickets/redesign.md, ч.2): коллекция → «Качать» → конкурс.
  // Конкурс в Telegram — по участию в таблице (inContest), вне Telegram — открыл «Конкурсы» (contests).
  // current — номер первого несделанного (1..3), 0 — всё сделано; show — показывать ли блок и приветствие.
  function startSteps({ cards = 0, grow = false, contests = false, inContest = false, tg = false, hidden = false } = {}) {
    const steps = [
      { id: 'collection', done: Number(cards) > 0 },
      { id: 'grow', done: !!grow },
      { id: 'contests', done: tg ? !!inContest : !!contests },
    ];
    const done = steps.filter((s) => s.done).length;
    const current = steps.findIndex((s) => !s.done) + 1;
    return { steps, done, total: steps.length, current, show: !hidden && current > 0 };
  }

  // Как бот понял запись: «🩸 Героический Штурм: D — 15–21 ноября (вс–сб), событие бота».
  // Сезон в профиле игрока (tickets/season-extras.md): из season.json (место с дележом, 💎) и contests.json (недели игрока).
  // Нет недель сезона у игрока — null (блока нет).
  function cupSeasonPlayer(file, contests, id) {
    const sz = file && file.season;
    if (!sz || !id) return null;
    const weeks = (contests || []).filter((c) => c && c.season === sz.id).map((c) => {
      const pl = (c.players || []).find((p) => String(p.id) === String(id));
      // full — засчитаны все крутки недели (в антитоп идут только такие, tickets/contest-antitop.md)
      return pl ? { id: c.id, name: c.name, n: (c.week && c.week.n) || null, points: pl.points, place: pl.place, of: (c.players || []).length, startedAt: c.startedAt, ranks: pl.ranks || {}, full: Number(pl.pulls) >= (Number(c.limit) || 100) } : null;
    }).filter(Boolean).sort((a, b) => a.startedAt - b.startedAt);
    if (!weeks.length) return null;
    const table = sz.table || [];
    const row = table.find((r) => String(r.id) === String(id)) || null;
    const best = weeks.reduce((a, w) => (w.points > a.points ? w : a), weeks[0]);
    // Худшая полная неделя: меньше очков; при равных — меньше SSS, потом SS… (как в антитопе бота); дальше — более ранняя.
    const worst = weeks.filter((w) => w.full).reduce((a, w) => {
      if (!a) return w;
      const d = w.points - a.points || ['SSS', 'SS', 'S', 'A', 'B', 'C', 'D', 'E', 'F'].reduce((x, r) => x || (Number(w.ranks[r]) || 0) - (Number(a.ranks[r]) || 0), 0);
      return d < 0 ? w : a;
    }, null);
    weeks.forEach((w) => { w.best = w === best; w.worst = w === worst; });
    const anti = sz.antitop && Array.isArray(sz.antitop.table) ? sz.antitop.table : null;
    const antiRow = anti ? anti.find((r) => String(r.id) === String(id)) || null : null;
    return {
      name: sz.name, place: row ? row.place : null, tied: row ? table.filter((r) => r.place === row.place).length : 0, of: table.length,
      points: row ? row.points : best.points, bestWeek: row ? row.weekN : best.n, prize: row ? row.prize || 0 : 0, share: row ? row.share || 0 : 0, weeks,
      worst: worst ? { points: worst.points, n: worst.n, name: worst.name } : null,
      antiPlace: antiRow ? antiRow.place : null, antiTied: antiRow ? anti.filter((r) => r.place === antiRow.place).length : 0, antiOf: anti ? anti.length : 0, antiPrize: antiRow ? antiRow.prize || 0 : 0,
    };
  }

  // ---------- Теги игроков (tickets/player-tags.md): tags.json пишет бот ----------
  // Ручные (ставит админ): admin, mod, sponsor, custom; авто (бот): champion, top10, veteran, newbie; twin — у кого есть main.
  // Порядок — по важности: первый тег — главный значок в таблицах. «Твинк» — последним (решение владельца 2026-11-30).
  const TAG_ORDER = ['admin', 'mod', 'champion', 'sponsor', 'custom', 'top10', 'veteran', 'newbie', 'twin'];
  const TAG_MANUAL = ['admin', 'mod', 'sponsor'];
  const TAG_COLORS = ['red', 'orange', 'green', 'blue', 'violet', 'gray'];
  const TAG_COLOR_NAMES = { red: 'красный', orange: 'оранжевый', green: 'зелёный', blue: 'синий', violet: 'фиолетовый', gray: 'серый' };
  const TAG_INFO = {
    admin: { emoji: '👑', label: 'Админ', color: 'red' },
    mod: { emoji: '🛡️', label: 'Модератор', color: 'blue' },
    champion: { emoji: '🏆', label: 'Чемпион сезона', color: 'orange' },
    sponsor: { emoji: '🎁', label: 'Спонсор', color: 'green' },
    custom: { emoji: '🏷', label: 'Свой тег', color: 'gray' },
    top10: { emoji: '🏅', label: 'Топ-10 сезона', color: 'violet' },
    veteran: { emoji: '🎖', label: 'Ветеран', color: 'gray' },
    newbie: { emoji: '🌱', label: 'Новичок', color: 'green' },
    twin: { emoji: '🔗', label: 'Твинк', color: 'gray' },
  };
  const TAG_TEXT_MAX = 24;
  // Свой тег: текст до 24 знаков без переносов, одна эмодзи, цвет — из палитры. Не подходит — null.
  function cleanCustomTag(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const text = String(raw.text || '').replace(/\s+/g, ' ').trim();
    if (!text || [...text].length > TAG_TEXT_MAX) return null;
    const emoji = String(raw.emoji || '').trim();
    if (emoji && !isOneEmoji(emoji)) return null;
    const color = TAG_COLORS.includes(raw.color) ? raw.color : 'gray';
    return { type: 'custom', text, ...(emoji ? { emoji } : {}), color };
  }
  function isOneEmoji(s) {
    if (s.length > 16 || !/\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(s) || /[\p{L}\p{N}\s]/u.test(s.replace(/[#*0-9]️?⃣/gu, ''))) return false;
    if (typeof Intl === 'object' && Intl.Segmenter) return [...new Intl.Segmenter('ru', { granularity: 'grapheme' }).segment(s)].length === 1;
    return true;
  }
  // tags.json → Map(ID → { tags, main, auto }); мусор отбрасывается. Нет файла — пустая карта (всё как без тегов).
  function tagMap(file) {
    const map = new Map();
    const players = file && file.players && typeof file.players === 'object' ? file.players : {};
    Object.keys(players).forEach((id) => {
      const p = players[id];
      if (!/^\d{1,20}$/.test(id) || !p || typeof p !== 'object') return;
      const tags = (Array.isArray(p.tags) ? p.tags : []).map((t) => (t && TAG_MANUAL.includes(t.type) ? { type: t.type } : t && t.type === 'custom' ? cleanCustomTag(t) : null)).filter(Boolean);
      const auto = (Array.isArray(p.auto) ? p.auto : []).filter((t) => t && ['champion', 'top10', 'veteran', 'newbie'].includes(t.type))
        .map((t) => ({ type: t.type, ...(t.season ? { season: String(t.season) } : {}) }));
      const main = /^\d{1,20}$/.test(String(p.main || '')) && String(p.main) !== id ? String(p.main) : '';
      if (tags.length || auto.length || main) map.set(id, { tags, auto, main });
    });
    return map;
  }
  const tagEntry = (map, id) => (map && id ? map.get(String(id)) : null) || null;
  // Основной у твинка: '' — не твинк. Цепочек нет: основной сам не бывает твинком (так пишет бот), здесь — только чтение.
  const twinMain = (map, id) => { const e = tagEntry(map, id); return e ? e.main : ''; };
  // Твинки основного — из main у других, по возрастанию ID.
  function twinsOf(map, id) {
    if (!map || !id) return [];
    const out = [];
    map.forEach((e, k) => { if (e.main === String(id)) out.push(k); });
    return out.sort((a, b) => (a.length - b.length) || (a < b ? -1 : a > b ? 1 : 0));
  }
  // Все теги игрока по порядку важности: { type, emoji, label, title, color }; label — коротко, title — с сезоном.
  function playerTags(map, id) {
    const e = tagEntry(map, id);
    if (!e) return [];
    const out = [];
    const add = (t) => {
      const info = TAG_INFO[t.type];
      if (t.type === 'custom') { out.push({ type: 'custom', emoji: t.emoji || info.emoji, label: t.text, title: t.text, color: t.color || 'gray' }); return; }
      const title = t.season ? `${info.label} «${t.season}»` : info.label;
      out.push({ type: t.type, emoji: info.emoji, label: title, title, color: info.color, ...(t.season ? { season: t.season } : {}) });
    };
    TAG_ORDER.forEach((type) => {
      if (type === 'twin') { if (e.main) add({ type }); return; }
      e.tags.filter((t) => t.type === type).forEach(add);
      e.auto.filter((t) => t.type === type).forEach(add);
    });
    return out;
  }
  // Главный значок для таблиц: первый по порядку или null.
  const mainBadge = (map, id) => playerTags(map, id)[0] || null;

  // ---------- Заход в мини-приложение (tickets/player-tags.md, часть 2) ----------
  // «Сегодня уже заходил» — своя метка у каждого Telegram ID: иначе второй аккаунт на том же устройстве заход не пришлёт.
  const visitKey = (id) => `ani-visit:${id}`;
  const DEVICE_KEY = 'ani-device';
  // Метка устройства: 16 случайных байт (hex), создаётся один раз. Хранилища нет — '' (метку не шлём, а не новую каждый раз).
  function deviceMark(storage, randomBytes) {
    if (!storage) return '';
    try {
      const old = storage.getItem(DEVICE_KEY) || '';
      if (/^[0-9a-f]{32}$/.test(old)) return old;
      const mark = Array.from(randomBytes(16), (b) => b.toString(16).padStart(2, '0')).join('');
      storage.setItem(DEVICE_KEY, mark);
      return storage.getItem(DEVICE_KEY) === mark ? mark : '';
    } catch (e) { return ''; }
  }
  // Текст для игроков о данных (п. 9, решение владельца 2026-11-28) — один для «🔒 Данные» и privacy.html.
  const PRIVACY_TEXT = 'Мини-приложение запоминает твой Telegram ID, дни заходов и технические данные входа (в зашифрованном виде). Это нужно, чтобы видеть, сколько нас, и честно вести конкурсы. Что ты смотришь, не записывается.';

  function calEventSummary(ev) {
    const dates = ev.start === ev.end ? calRangeText(ev.start, ev.end) : `${calRangeText(ev.start, ev.end, false)} (${calWeekday(ev.start)}–${calWeekday(ev.end)})`;
    const parts = [`${dates}${ev.time ? `, ${ev.time} МСК` : ''}`];
    if (ev.every) parts.push(`каждые ${ev.every} ${plural(ev.every, 'день', 'дня', 'дней')}`);
    parts.push(CAL_KINDS[ev.kind] === 'наше' ? 'наше событие' : CAL_KINDS[ev.kind] || CAL_KINDS.bot);
    return `${ev.title} — ${parts.join(', ')}`;
  }

  // ---------- Планировщик ивентов сезона (tickets/event-planner.md) ----------
  // Сезон — 3 месяца, блоки по 7 дней, в блоке 3 разных ивента, между блоками 1–2 дня; последний день ивентов — за день до конца сезона.
  // Правила владельца (2026-11-30): жёсткие — ошибки (публиковать нельзя), мягкие — подсказки. Страница считает сразу, бот проверяет тем же.
  const PLAN_EVENTS = [
    { key: 'fest', emoji: '🥡', name: 'Рекрут-Фест' },
    { key: 'prestige', emoji: '💎', name: 'Престиж Капитала' },
    { key: 'evo', emoji: '✨', name: 'Эволюция героя' },
    { key: 'daily', emoji: '📜', name: 'Дневной вызов' },
    { key: 'marathon', emoji: '🥏', name: 'Марафон свершений' },
    { key: 'arcane', emoji: '🪢', name: 'Аркейн' },
    { key: 'epoch', emoji: '📗', name: 'Эпоха Низших', ranks: 'many' },
    { key: 'storm', emoji: '🩸', name: 'Героический Штурм', ranks: 'one' },
    { key: 'squad', emoji: '🔰', name: 'Битва Отрядов' },
  ];
  const PLAN_BY_KEY = Object.fromEntries(PLAN_EVENTS.map((e) => [e.key, e]));
  const PLAN_RANKS = ['F', 'E', 'D', 'C', 'B', 'A', 'S', 'SS', 'SSS'];
  const PLAN_STORM_RANKS = ['F', 'E', 'D', 'C', 'B', 'A'];
  const PLAN_FIRST = ['fest', 'prestige', 'evo'];
  const PLAN_BLOCK_DAYS = 7;
  const PLAN_LONG = 6;  // «давно не было»: от прошлого раза 6 блоков и больше (≈ раз в месяц — каждые 3–5 блоков)
  const PLAN_PAIR = 3;  // одинаковая пара в стольких блоках — подсказка
  const PLAN_SEASON_KINDS = { spring: { m: 3, name: 'Весна', code: 's' }, summer: { m: 6, name: 'Лето', code: 'u' }, autumn: { m: 9, name: 'Осень', code: 'a' }, winter: { m: 12, name: 'Зима', code: 'w' } };
  const PLAN_SEASON_ORDER = ['spring', 'summer', 'autumn', 'winter'];
  const PLAN_FIRST_SEASON = '2026-autumn';

  // '2026-winter' → { id, name: 'Зима 2026/2027', start, end (последний день сезона), last (последний день ивентов), code: 'w26' }.
  function planSeason(id) {
    const m = /^(\d{4})-(spring|summer|autumn|winter)$/.exec(String(id || ''));
    if (!m) return null;
    const y = Number(m[1]);
    const k = PLAN_SEASON_KINDS[m[2]];
    const start = calIso(y, k.m, 1);
    const next = k.m === 12 ? calIso(y + 1, 3, 1) : calIso(y, k.m + 3, 1);
    const end = calAdd(next, -1);
    return { id: m[0], kind: m[2], year: y, name: m[2] === 'winter' ? `${k.name} ${y}/${y + 1}` : `${k.name} ${y}`, start, end, last: calAdd(end, -1), code: `${k.code}${String(y).slice(2)}` };
  }
  // Сезон, в который попадает день 'ГГГГ-ММ-ДД'.
  function planSeasonOf(day) {
    const y = Number(String(day).slice(0, 4));
    const mo = Number(String(day).slice(5, 7));
    if (mo === 12) return `${y}-winter`;
    if (mo <= 2) return `${y - 1}-winter`;
    return `${y}-${mo <= 5 ? 'spring' : mo <= 8 ? 'summer' : 'autumn'}`;
  }
  // На n сезонов вперёд (n < 0 — назад).
  function planSeasonShift(id, n) {
    const s = planSeason(id);
    if (!s) return null;
    const i = s.year * 4 + PLAN_SEASON_ORDER.indexOf(s.kind) + n;
    return `${Math.floor(i / 4)}-${PLAN_SEASON_ORDER[((i % 4) + 4) % 4]}`;
  }

  // Сколько блоков влезает и перерывы по умолчанию: по 1 дню, лишние дни — по одному, равномерно.
  function planLayout(seasonId) {
    const s = planSeason(seasonId);
    if (!s) return null;
    const days = calDiff(s.start, s.last) + 1;
    const n = Math.floor((days + 1) / (PLAN_BLOCK_DAYS + 1));
    const extra = days - n * PLAN_BLOCK_DAYS - (n - 1);
    const gaps = Array(n - 1).fill(1);
    for (let k = 0; k < extra; k++) gaps[Math.min(n - 2, Math.floor(((k + 0.5) * (n - 1)) / extra))] += 1;
    return { n, extra, gaps };
  }
  const planDay = (iso) => `${calDate(iso).getUTCDate()} ${CAL_MONTHS[calDate(iso).getUTCMonth()]}`;
  // «1–7 декабря», «25 сентября – 1 октября» (без года — как в посте владельца).
  function planRangeText(start, end) {
    const a = calDate(start);
    const b = calDate(end);
    return a.getUTCMonth() === b.getUTCMonth() ? `${a.getUTCDate()}–${planDay(end)}` : `${planDay(start)} – ${planDay(end)}`;
  }
  // Даты блоков по перерывам. ok — последний блок кончается ровно за день до конца сезона.
  function planDates(seasonId, gaps) {
    const s = planSeason(seasonId);
    const lay = planLayout(seasonId);
    if (!s) return { ok: false, blocks: [], error: 'Нет такого сезона' };
    const g = Array.isArray(gaps) && gaps.length === lay.n - 1 ? gaps : lay.gaps;
    const blocks = [];
    let start = s.start;
    for (let i = 0; i < lay.n; i++) {
      const end = calAdd(start, PLAN_BLOCK_DAYS - 1);
      blocks.push({ start, end, gap: i < lay.n - 1 ? g[i] : 0 });
      start = calAdd(end, (g[i] || 0) + 1);
    }
    const lastEnd = blocks[blocks.length - 1].end;
    const diff = calDiff(lastEnd, s.last);
    const bad = g.some((x) => !Number.isInteger(x) || x < 1);
    let error = '';
    if (bad) error = 'Перерыв между блоками — не меньше 1 дня.';
    else if (diff > 0) error = `Последний блок кончается ${planDay(lastEnd)}, а должен ${planDay(s.last)}: добавь ${diff} ${plural(diff, 'день', 'дня', 'дней')} в перерывы.`;
    else if (diff < 0) error = `Последний блок кончается ${planDay(lastEnd)}, а должен ${planDay(s.last)}: убери ${-diff} ${plural(-diff, 'день', 'дня', 'дней')} из перерывов.`;
    return { ok: !error, blocks, error, last: s.last };
  }

  const planRankSort = (list) => PLAN_RANKS.filter((r) => list.includes(r));
  // Ячейка: null или { key, ranks }; ранги — только для Эпохи (несколько) и Штурма (один, F–A).
  function planCell(c) {
    if (!c || typeof c !== 'object' || !PLAN_BY_KEY[c.key]) return null;
    const kind = PLAN_BY_KEY[c.key].ranks;
    const raw = Array.isArray(c.ranks) ? c.ranks.map((r) => String(r).toUpperCase()) : [];
    const ranks = kind === 'many' ? planRankSort(raw) : kind === 'one' ? raw.filter((r) => PLAN_STORM_RANKS.includes(r)).slice(0, 1) : [];
    return { key: c.key, ranks };
  }
  function planEmpty(seasonId) {
    const lay = planLayout(seasonId);
    return lay ? { v: 1, season: seasonId, gaps: lay.gaps.slice(), blocks: Array.from({ length: lay.n }, () => [null, null, null]) } : null;
  }
  // Черновик из запроса или файла → целый вид (лишнее отброшено, не хватает — пусто).
  function planNormalize(raw, seasonId) {
    const base = planEmpty(seasonId);
    if (!base) return null;
    const r = raw && typeof raw === 'object' ? raw : {};
    if (Array.isArray(r.gaps) && r.gaps.length === base.gaps.length && r.gaps.every((x) => Number.isInteger(x) && x >= 1 && x <= 7)) base.gaps = r.gaps.slice();
    const blocks = Array.isArray(r.blocks) ? r.blocks : [];
    base.blocks = base.blocks.map((b, i) => [0, 1, 2].map((c) => planCell(Array.isArray(blocks[i]) ? blocks[i][c] : null)));
    return base;
  }

  // «📗 Эпоха Низших: F B S SSS» (календарь) или «📗 Эпоха Низших F B S SSS» (пост, sep: ' ').
  function planTitle(cell, sep = ': ') {
    const ev = PLAN_BY_KEY[cell.key];
    return `${ev.emoji} ${ev.name}${cell.ranks && cell.ranks.length ? `${sep}${cell.ranks.join(' ')}` : ''}`;
  }
  const planLetters = (s) => String(s || '').toLowerCase().replace(/ё/g, 'е').replace(/[^a-zа-я]/g, '');
  // Ивент по названию события календаря или строке поста (эмодзи и регистр не важны).
  function planKeyOf(title) {
    const t = planLetters(title);
    const ev = PLAN_EVENTS.find((e) => t.startsWith(planLetters(e.name)));
    return ev ? ev.key : null;
  }
  const planFestBlock = (i, n) => i % 2 === 0 && i <= n - 3; // 0-based: блоки 1, 3, 5, … кроме двух последних
  const planKeys = (block) => block.filter(Boolean).map((c) => c.key);

  // Проверка расписания. history — расписания прошлых сезонов (для Штурма за 3 сезона).
  // → { dates, errors: [{ block, text, kind: 'rule' | 'fill' }], warnings: [{ block, text }], empty, counts, since(b), current, epoch, storm, ok }.
  function planCheck(plan, history = []) {
    const s = planSeason(plan.season);
    const n = plan.blocks.length;
    const dates = planDates(plan.season, plan.gaps);
    const errors = [];
    const warnings = [];
    const err = (block, text, kind = 'rule') => errors.push({ block, text, kind });
    const warn = (block, text) => warnings.push({ block, text });
    const name = (k) => PLAN_BY_KEY[k].name;
    const B = (i) => `Блок ${i + 1}`;
    if (!dates.ok) err(null, dates.error);
    let empty = 0;
    plan.blocks.forEach((block, i) => {
      const keys = planKeys(block);
      empty += 3 - keys.length;
      const full = keys.length === 3;
      [...new Set(keys)].filter((k) => keys.indexOf(k) !== keys.lastIndexOf(k)).forEach((k) => err(i, `${B(i)}: «${name(k)}» дважды — в блоке 3 разных ивента.`));
      if (i === 0 && keys.some((k) => !PLAN_FIRST.includes(k))) err(i, 'Блок 1 — всегда Рекрут-Фест, Престиж Капитала и Эволюция героя.');
      if (i === n - 1 && full && !keys.includes('prestige')) err(i, `${B(i)} (последний): нужен Престиж Капитала.`);
      if (planFestBlock(i, n) && full && !keys.includes('fest')) err(i, `${B(i)}: нужен Рекрут-Фест (он через блок: 1, 3, 5, …).`);
      if (!planFestBlock(i, n) && keys.includes('fest')) err(i, `${B(i)}: Рекрут-Фест здесь нельзя — только в блоках ${plan.blocks.map((x, j) => j).filter((j) => planFestBlock(j, n)).map((j) => j + 1).join(', ')}.`);
      block.forEach((c) => {
        if (!c) return;
        if (c.key === 'epoch' && !c.ranks.length) err(i, `${B(i)}: у Эпохи Низших не выбраны ранги.`, 'fill');
        if (c.key === 'storm' && !c.ranks.length) err(i, `${B(i)}: у Героического Штурма не выбран ранг.`, 'fill');
      });
    });
    if (empty) err(null, `Пустых ячеек: ${empty}.`, 'fill');

    // Счётчик и «давно не было».
    const where = {};
    PLAN_EVENTS.forEach((e) => { where[e.key] = []; });
    plan.blocks.forEach((block, i) => [...new Set(planKeys(block))].forEach((k) => where[k].push(i)));
    const others = PLAN_EVENTS.filter((e) => e.key !== 'fest');
    const avg = others.reduce((sum, e) => sum + where[e.key].length, 0) / others.length;
    const counts = PLAN_EVENTS.map((e) => ({ key: e.key, n: where[e.key].length, low: e.key !== 'fest' && where[e.key].length <= avg - 1 }))
      .sort((a, b) => b.n - a.n || PLAN_EVENTS.findIndex((e) => e.key === a.key) - PLAN_EVENTS.findIndex((e) => e.key === b.key));
    const current = plan.blocks.findIndex((b) => planKeys(b).length < 3);
    // Сколько блоков ивента не было к блоку b (null — в этом сезоне ещё не было).
    const since = (b) => PLAN_EVENTS.map((e) => {
      const before = where[e.key].filter((i) => i < b);
      return { key: e.key, blocks: before.length ? b - before[before.length - 1] : null };
    }).sort((x, y) => (y.blocks === null ? 99 : y.blocks) - (x.blocks === null ? 99 : x.blocks));

    // Мягкие: соседние блоки, давно не было, повторы троек и пар.
    for (let i = 0; i + 1 < n; i++) {
      const next = planKeys(plan.blocks[i + 1]);
      [...new Set(planKeys(plan.blocks[i]))].filter((k) => next.includes(k)).forEach((k) => warn(i + 1, `Блоки ${i + 1} и ${i + 2}: «${name(k)}» подряд.`));
    }
    PLAN_EVENTS.forEach((e) => {
      const list = where[e.key];
      for (let j = 1; j < list.length; j++) if (list[j] - list[j - 1] >= PLAN_LONG) warn(list[j], `«${e.name}»: перерыв ${list[j] - list[j - 1] - 1} ${plural(list[j] - list[j - 1] - 1, 'блок', 'блока', 'блоков')} (между блоками ${list[j - 1] + 1} и ${list[j] + 1}).`);
      if (!empty && !list.length) warn(null, `«${e.name}» — ни разу за сезон.`);
    });
    if (!empty) counts.filter((c) => c.low).forEach((c) => warn(null, `«${name(c.key)}» — ${c.n} за сезон, меньше остальных.`));
    const sets = plan.blocks.map((b) => planKeys(b)).map((k) => (k.length === 3 ? k.slice().sort().join('+') : ''));
    sets.forEach((key, i) => { const j = sets.indexOf(key); if (key && j < i) warn(i, `Блоки ${j + 1} и ${i + 1}: одинаковые тройки ивентов.`); });
    const pairs = {};
    plan.blocks.forEach((b, i) => {
      const k = [...new Set(planKeys(b))].sort();
      for (let x = 0; x < k.length; x++) for (let y = x + 1; y < k.length; y++) (pairs[`${k[x]}+${k[y]}`] = pairs[`${k[x]}+${k[y]}`] || []).push(i);
    });
    Object.entries(pairs).filter(([, list]) => list.length >= PLAN_PAIR).forEach(([p, list]) => {
      const [a, b] = p.split('+');
      warn(null, `Пара «${name(a)} + ${name(b)}» — в блоках ${list.map((i) => i + 1).join(', ')}.`);
    });

    // Эпоха Низших: все ранги за сезон, без перекоса, SS и SSS чередуются, в последней — оба.
    const epochs = [];
    plan.blocks.forEach((b, i) => b.forEach((c) => { if (c && c.key === 'epoch') epochs.push({ block: i, ranks: c.ranks }); }));
    const used = new Set(epochs.flatMap((x) => x.ranks));
    const tailFull = (i) => plan.blocks.slice(i + 1).every((b) => planKeys(b).length === 3);
    let prevSs = '';
    epochs.forEach((x, j) => {
      if (!x.ranks.length) return;
      const B2 = `${B(x.block)}, Эпоха`;
      const isLast = j === epochs.length - 1 && tailFull(x.block);
      if (x.ranks.length < 3 || x.ranks.length > 5) warn(x.block, `${B2}: ${x.ranks.length} ${plural(x.ranks.length, 'ранг', 'ранга', 'рангов')}, обычно около 4.`);
      if (!x.ranks.some((r) => ['F', 'E', 'D'].includes(r))) warn(x.block, `${B2}: нет низких рангов (F, E, D) — перекос вверх.`);
      if (!x.ranks.some((r) => ['S', 'SS', 'SSS'].includes(r))) warn(x.block, `${B2}: нет высоких рангов (S, SS, SSS) — перекос вниз.`);
      const ss = x.ranks.includes('SS');
      const sss = x.ranks.includes('SSS');
      if (isLast) { if (!ss || !sss) warn(x.block, `${B2} (последняя в сезоне): нужны оба — SS и SSS.`); return; }
      if (ss && sss) warn(x.block, `${B2}: SS и SSS вместе — только в последней Эпохе сезона.`);
      else if (!ss && !sss) warn(x.block, `${B2}: нет ни SS, ни SSS — нужен один из них.`);
      else {
        const cur = ss ? 'SS' : 'SSS';
        if (cur === prevSs) warn(x.block, `${B2}: снова ${cur} — SS и SSS чередуются.`);
        prevSs = cur;
      }
    });
    const missing = PLAN_RANKS.filter((r) => !used.has(r));
    if (!empty && epochs.length && missing.length) warn(null, `Эпоха Низших: за сезон не было рангов ${missing.join(', ')}.`);
    const lastSs = [...epochs].reverse().find((x) => x.ranks.length && !(x.ranks.includes('SS') && x.ranks.includes('SSS')));
    const epoch = { count: epochs.length, missing, next: lastSs ? (lastSs.ranks.includes('SS') ? 'SSS' : 'SS') : 'SS или SSS' };

    // Героический Штурм: за 3 сезона подряд (этот и 2 прошлых) — все 6 рангов.
    const past = [planSeasonShift(plan.season, -2), planSeasonShift(plan.season, -1)].map((id) => (history || []).find((p) => p && p.season === id)).filter(Boolean);
    const stormsOf = (p) => p.blocks.flatMap((b, i) => b.filter((c) => c && c.key === 'storm' && c.ranks.length).map((c) => ({ block: i, rank: c.ranks[0] })));
    const window = [...past.map((p) => ({ season: p.season, name: planSeason(p.season).name, ranks: stormsOf(p).map((x) => x.rank) })), { season: plan.season, name: s.name, ranks: stormsOf(plan).map((x) => x.rank) }];
    const seen = new Set();
    window.forEach((w) => w.ranks.forEach((r) => seen.add(r)));
    const need = PLAN_STORM_RANKS.filter((r) => !seen.has(r));
    const before = new Set(past.flatMap((p) => stormsOf(p).map((x) => x.rank)));
    const mine = stormsOf(plan);
    mine.forEach((x, j) => {
      const again = before.has(x.rank) || mine.slice(0, j).some((y) => y.rank === x.rank);
      const left = PLAN_STORM_RANKS.filter((r) => !before.has(r) && !mine.slice(0, j).some((y) => y.rank === r));
      if (again && left.length) warn(x.block, `${B(x.block)}, Штурм ${x.rank}: уже был за 3 сезона, а ${left.join(', ')} — ещё нет.`);
    });
    const storm = { window, need };

    const rules = errors.filter((e) => e.kind === 'rule');
    return { dates, errors, warnings, rules, empty, counts, since, current, epoch, storm, ok: !errors.length };
  }

  // Детерминированный «шум» для «другого варианта»: одинаковый ввод — одинаковый результат.
  function planNoise(variant, ...parts) {
    if (!variant) return 0;
    let h = 2166136261;
    const s = `${variant}|${parts.join('|')}`;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
    return (h % 1000) / 1000;
  }

  // «Заполнить пустые»: жёсткие правила — всегда, мягкие — как можно лучше (давность, счётчик, без повторов троек и соседних).
  // Заполненное владельцем не меняется; ранги — тоже только там, где их нет.
  function planFill(plan, history = [], variant = 0) {
    const p = { ...plan, gaps: plan.gaps.slice(), blocks: plan.blocks.map((b) => b.map((c) => (c ? { key: c.key, ranks: c.ranks.slice() } : null))) };
    const n = p.blocks.length;
    const keysAt = (i) => (i >= 0 && i < n ? planKeys(p.blocks[i]) : []);
    const count = (k) => p.blocks.filter((b) => planKeys(b).includes(k)).length;
    const lastBefore = (k, i) => { for (let j = i - 1; j >= 0; j--) if (keysAt(j).includes(k)) return j; return -1; };
    const nextAfter = (k, i) => { for (let j = i + 1; j < n; j++) if (keysAt(j).includes(k)) return j; return -1; };
    const pairCount = (a, b) => p.blocks.filter((x) => { const k = planKeys(x); return k.includes(a) && k.includes(b); }).length;
    const others = PLAN_EVENTS.filter((e) => e.key !== 'fest').map((e) => e.key);
    for (let i = 0; i < n; i++) {
      const block = p.blocks[i];
      for (let c = 0; c < 3; c++) {
        if (block[c]) continue;
        const have = planKeys(block);
        const holes = block.filter((x) => !x).length;
        let pool;
        if (i === 0) pool = PLAN_FIRST.filter((k) => !have.includes(k));
        else if (planFestBlock(i, n) && !have.includes('fest')) pool = ['fest'];
        else if (i === n - 1 && !have.includes('prestige')) pool = ['prestige'];
        else pool = others.filter((k) => !have.includes(k));
        if (!pool.length) continue;
        const score = (k) => {
          let v = 0;
          if (keysAt(i - 1).includes(k) || keysAt(i + 1).includes(k)) v += 100;
          // Перед последним блоком (там Престиж) Престиж не ставим.
          if (k === 'prestige' && i === n - 2) v += 100;
          if (holes === 1) {
            const set = [...have, k].sort().join('+');
            if (p.blocks.some((b, j) => j !== i && planKeys(b).length === 3 && planKeys(b).slice().sort().join('+') === set)) v += 200;
          }
          have.forEach((h) => { v += pairCount(h, k) * 12; });
          const prev = lastBefore(k, i);
          const next = nextAfter(k, i);
          v -= Math.min(prev < 0 ? i + 3 : i - prev, 6) * 6;
          if (next >= 0) v -= Math.min(next - i, 6) * 3;
          v += count(k) * 10;
          return v + planNoise(variant, i, c, k) * 14;
        };
        const best = pool.map((k) => ({ k, v: score(k) })).sort((a, b) => a.v - b.v || others.indexOf(a.k) - others.indexOf(b.k))[0];
        block[c] = { key: best.k, ranks: [] };
      }
    }
    // Ранги — вторым проходом, когда известно, какая Эпоха последняя.
    const epochs = [];
    p.blocks.forEach((b) => b.forEach((c) => { if (c && c.key === 'epoch') epochs.push(c); }));
    epochs.forEach((cell, j) => {
      if (cell.ranks.length) return;
      const used = new Set(epochs.filter((x) => x !== cell).flatMap((x) => x.ranks));
      const isLast = j === epochs.length - 1;
      let ss;
      if (isLast) ss = ['SS', 'SSS'];
      else {
        const prev = epochs.slice(0, j).reverse().find((x) => x.ranks.length && x.ranks.includes('SS') !== x.ranks.includes('SSS'));
        const next = epochs.slice(j + 1).find((x) => x.ranks.length && x.ranks.includes('SS') !== x.ranks.includes('SSS') && epochs.indexOf(x) !== epochs.length - 1);
        if (prev) ss = [prev.ranks.includes('SS') ? 'SSS' : 'SS'];
        else if (next) ss = [next.ranks.includes('SS') ? 'SSS' : 'SS'];
        else ss = ['SSS'];
      }
      const groups = [['F', 'E', 'D'], ['C', 'B'], ['A', 'S']];
      const pick = groups.map((g, gi) => {
        const fresh = g.filter((r) => !used.has(r));
        const list = fresh.length ? fresh : g;
        return list[Math.floor(planNoise(variant || 1, 'epoch', j, gi) * 1000 + j) % list.length];
      });
      cell.ranks = planRankSort([...pick, ...ss]);
      cell.ranks.forEach((r) => used.add(r));
    });
    const past = [planSeasonShift(p.season, -2), planSeasonShift(p.season, -1)].map((id) => (history || []).find((x) => x && x.season === id)).filter(Boolean);
    const window = past.flatMap((x) => x.blocks.flatMap((b) => b.filter((c) => c && c.key === 'storm' && c.ranks.length).map((c) => c.ranks[0])));
    const storms = [];
    p.blocks.forEach((b) => b.forEach((c) => { if (c && c.key === 'storm') storms.push(c); }));
    storms.forEach((cell) => {
      if (cell.ranks.length) return;
      const seen = [...window, ...storms.filter((x) => x !== cell && x.ranks.length).map((x) => x.ranks[0])];
      const need = PLAN_STORM_RANKS.filter((r) => !seen.includes(r));
      const prev = storms.slice(0, storms.indexOf(cell)).reverse().find((x) => x.ranks.length);
      const far = (r) => (prev ? -Math.abs(PLAN_STORM_RANKS.indexOf(r) - PLAN_STORM_RANKS.indexOf(prev.ranks[0])) : 0);
      const list = need.length ? need : PLAN_STORM_RANKS.slice().sort((a, b) => seen.filter((r) => r === a).length - seen.filter((r) => r === b).length || far(a) - far(b));
      cell.ranks = [list[0]];
    });
    return p;
  }

  // События календаря из расписания: { cell: 'b3c2', key, title, start, end } — по одному на заполненную ячейку.
  function planEvents(plan) {
    const d = planDates(plan.season, plan.gaps);
    const out = [];
    plan.blocks.forEach((b, i) => b.forEach((c, j) => {
      if (c && d.blocks[i]) out.push({ cell: `b${i + 1}c${j + 1}`, key: c.key, title: planTitle(c), start: d.blocks[i].start, end: d.blocks[i].end });
    }));
    return out;
  }

  // Текст поста для игроков — в формате владельца, без ✅ и 🏆; счётчик — по убыванию, при равных — кто раньше появился.
  function planPostText(plan) {
    const d = planDates(plan.season, plan.gaps);
    const lines = ['📅 Расписание ивентов'];
    const first = {};
    const count = {};
    plan.blocks.forEach((b, i) => {
      if (!b.some(Boolean)) return;
      lines.push(planRangeText(d.blocks[i].start, d.blocks[i].end));
      b.forEach((c, j) => {
        if (!c) return;
        lines.push(`- ${planTitle(c, ' ')}`);
        if (!(c.key in first)) first[c.key] = i * 3 + j;
        count[c.key] = (count[c.key] || 0) + 1;
      });
    });
    const keys = Object.keys(count).sort((a, b) => count[b] - count[a] || first[a] - first[b]);
    if (keys.length) {
      lines.push('📊 Итоговое количество ивентов за сезон:');
      keys.forEach((k) => lines.push(`- ${PLAN_BY_KEY[k].emoji} ${PLAN_BY_KEY[k].name}: x${count[k]}`));
    }
    return lines.join('\n');
  }

  // Разбор поста или черновика владельца (с ✅ или без, «1🏆» — личные отметки, счётчик в конце не читается).
  // → { plan } или { error }. Даты должны лечь в сезон: первый блок — с 1-го дня, по 7 дней.
  const PLAN_MONTH_STEMS = ['январ', 'феврал', 'март', 'апрел', 'ма', 'июн', 'июл', 'август', 'сентябр', 'октябр', 'ноябр', 'декабр'];
  const planMonth = (word) => {
    const w = String(word || '').toLowerCase();
    const i = PLAN_MONTH_STEMS.findIndex((st) => w.startsWith(st));
    return i < 0 ? null : i + 1;
  };
  const PLAN_LATIN = { 'А': 'A', 'В': 'B', 'С': 'C', 'Е': 'E', 'Д': 'D', 'Ф': 'F', 'Ѕ': 'S' };
  function planParse(text, seasonId) {
    const s = planSeason(seasonId);
    const lay = planLayout(seasonId);
    if (!s) return { error: 'Нет такого сезона.' };
    const dayIn = (d, mo) => [s.year, s.year + 1].map((y) => calIso(y, mo, d)).find((iso) => calValid(iso) && iso >= s.start && iso <= s.end) || null;
    const blocks = [];
    const bad = [];
    for (const raw of String(text || '').replace(/\r/g, '').split('\n')) {
      const line = raw.trim();
      if (!line) continue;
      if (/📊/.test(line)) break;
      if (/^📅/.test(line) || /^\d+\s*🏆\s*$/.test(line) || /[xх×]\s*\d+\s*$/i.test(line)) continue;
      const dm = /^(?:✅\s*)?(\d{1,2})(?:\s+([а-яё]+))?\s*[-–—]\s*(\d{1,2})\s+([а-яё]+)\s*$/i.exec(line);
      if (dm) {
        const m2 = planMonth(dm[4]);
        const m1 = dm[2] ? planMonth(dm[2]) : m2;
        const start = m1 && dayIn(Number(dm[1]), m1);
        const end = m2 && dayIn(Number(dm[3]), m2);
        if (!start || !end) { bad.push(`даты «${line}» — не в сезоне ${s.name}`); continue; }
        blocks.push({ start, end, cells: [], line });
        continue;
      }
      const body = line.replace(/^[-•—*]\s*/, '');
      const key = planKeyOf(body.replace(/^[^a-zа-яё]+/i, ''));
      if (!key) { bad.push(`не понял строку «${line}»`); continue; }
      if (!blocks.length) { bad.push(`ивент до первых дат: «${line}»`); continue; }
      const ev = PLAN_BY_KEY[key];
      const re = new RegExp(ev.name.split(/[\s-]+/).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[\\s-]*'), 'i');
      const at = re.exec(body.replace(/ё/gi, 'е'));
      const rest = at ? body.slice(at.index + at[0].length) : '';
      const ranks = rest.replace(/[:,;]/g, ' ').split(/\s+/).filter(Boolean).map((t) => t.toUpperCase().split('').map((ch) => PLAN_LATIN[ch] || ch).join('')).filter((t) => PLAN_RANKS.includes(t));
      const cur = blocks[blocks.length - 1];
      if (cur.cells.length >= 3) { bad.push(`в блоке «${cur.line}» больше 3 ивентов`); continue; }
      cur.cells.push(planCell({ key, ranks }));
    }
    if (bad.length) return { error: `Не получилось: ${bad.slice(0, 5).join('; ')}.` };
    if (blocks.length !== lay.n) return { error: `Блоков ${blocks.length}, а в сезоне ${s.name} их ${lay.n}.` };
    if (blocks[0].start !== s.start) return { error: `Первый блок должен начинаться ${planDay(s.start)}, а начинается ${planDay(blocks[0].start)}.` };
    const gaps = [];
    for (let i = 0; i < blocks.length; i++) {
      if (calDiff(blocks[i].start, blocks[i].end) !== PLAN_BLOCK_DAYS - 1) return { error: `Блок «${blocks[i].line}» — не 7 дней.` };
      if (i) {
        const g = calDiff(blocks[i - 1].end, blocks[i].start) - 1;
        if (g < 1) return { error: `Между «${blocks[i - 1].line}» и «${blocks[i].line}» нет перерыва.` };
        gaps.push(g);
      }
    }
    const plan = planNormalize({ gaps, blocks: blocks.map((b) => [0, 1, 2].map((j) => b.cells[j] || null)) }, seasonId);
    if (plan.gaps.join() !== gaps.join()) return { error: 'Перерывы между блоками не подходят (1–7 дней).' };
    return { plan };
  }

  // Общий переключатель звука сайта: одно состояние на всё, хранится в storage (может быть недоступен).
  const SOUND_KEY = 'ani-sound';
  function createSound(storage) {
    let on = false;
    try { on = !!storage && storage.getItem(SOUND_KEY) === '1'; } catch (e) { on = false; }
    const subs = [];
    const api = {
      get on() { return on; },
      set(v) {
        on = !!v;
        try { if (storage) storage.setItem(SOUND_KEY, on ? '1' : '0'); } catch (e) { /* выбор просто не запомнится */ }
        subs.forEach((f) => f(on));
      },
      toggle() { api.set(!on); },
      subscribe(f) { subs.push(f); },
    };
    return api;
  }

  // ---------- Картинки тайтла из админ-панели (tickets/card-import.md) ----------
  // Оглавление zip (центральный каталог) → [{ name, method, size, csize, start }]; распаковка — на странице (DecompressionStream).
  // Имена: флаг UTF-8 или UTF-8 без флага; иначе — CP866 (архиватор Windows с русскими именами).
  function zipName(raw, utf8) {
    if (typeof TextDecoder === 'undefined') return String.fromCharCode(...raw);
    if (utf8) return new TextDecoder('utf-8').decode(raw);
    try { return new TextDecoder('utf-8', { fatal: true }).decode(raw); } catch (e) { /* не UTF-8 */ }
    try { return new TextDecoder('ibm866').decode(raw); } catch (e) { return new TextDecoder('utf-8').decode(raw); }
  }
  function zipEntries(bytes) {
    const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const dv = new DataView(u.buffer, u.byteOffset, u.byteLength);
    let end = -1;
    for (let i = u.length - 22; i >= Math.max(0, u.length - 65557); i -= 1) if (dv.getUint32(i, true) === 0x06054b50) { end = i; break; }
    if (end < 0) throw new Error('Это не zip-архив');
    const count = dv.getUint16(end + 10, true);
    const dir = dv.getUint32(end + 16, true);
    if (count === 0xffff || dir === 0xffffffff) throw new Error('Архив в формате zip64 — сожми папку обычным zip');
    const out = [];
    let p = dir;
    for (let n = 0; n < count; n += 1) {
      if (p + 46 > u.length || dv.getUint32(p, true) !== 0x02014b50) throw new Error('Архив повреждён');
      const flags = dv.getUint16(p + 8, true);
      const nameLen = dv.getUint16(p + 28, true);
      const skip = nameLen + dv.getUint16(p + 30, true) + dv.getUint16(p + 32, true);
      const local = dv.getUint32(p + 42, true);
      const name = zipName(u.subarray(p + 46, p + 46 + nameLen), flags & 0x800);
      if (local + 30 > u.length || dv.getUint32(local, true) !== 0x04034b50) throw new Error('Архив повреждён');
      const start = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
      const csize = dv.getUint32(p + 20, true);
      if (!name.endsWith('/')) {
        out.push({ name, method: dv.getUint16(p + 10, true), size: dv.getUint32(p + 24, true), csize, start, encrypted: !!(flags & 1) });
      }
      p += 46 + skip;
    }
    return out;
  }

  // Файлы картинок → герои тайтла: ранг — по папке (SSS/…/F, кириллица-двойник тоже), имя — по имени файла.
  // Сначала имя как у кода героя (регистр, ё, пробелы), потом — без знаков, которых не бывает в именах файлов.
  // Без папки ранга — по одному имени, если герой с таким именем в тайтле один. → [{ path, rank, name, code, why }]
  // why: '' — найден; 'unknown' — нет такого; 'many' — несколько; 'dup' — второй файл того же героя; 'skip' — не картинка.
  const IMPORT_RANKS = ['SSS', 'SS', 'S', 'A', 'B', 'C', 'D', 'E', 'F'];
  const IMPORT_LOOK = { А: 'A', В: 'B', Е: 'E', С: 'C' };
  const importRank = (s) => {
    const r = String(s).trim().toUpperCase().replace(/[АВЕС]/g, (c) => IMPORT_LOOK[c]).replace(/[-\s]*(РАНГ|RANK)$/, '');
    return IMPORT_RANKS.includes(r) ? r : '';
  };
  function cardImportMatch(paths, list) {
    const loose = (s) => normName(s).replace(/[^\p{L}\p{N}]+/gu, '');
    const index = (key) => {
      const map = new Map();
      list.forEach((h) => { const k = key(h); map.set(k, [...(map.get(k) || []), h]); });
      return map;
    };
    const exact = index((h) => `${h.rank}|${normName(h.name)}`);
    const rough = index((h) => `${h.rank}|${loose(h.name)}`);
    const byName = index((h) => normName(h.name));
    const byLoose = index((h) => loose(h.name));
    const seen = new Set();
    return paths.map((path) => {
      const parts = String(path).normalize('NFC').split(/[\\/]+/).filter(Boolean);
      const file = parts.pop() || '';
      const m = /^(.+)\.(webp|jpe?g|png)$/i.exec(file);
      if (!m || file.startsWith('._') || parts.includes('__MACOSX')) return { path, rank: '', name: file, code: '', why: 'skip' };
      const name = m[1].trim();
      const rank = parts.map(importRank).filter(Boolean).pop() || '';
      let found = rank ? exact.get(`${rank}|${normName(name)}`) || rough.get(`${rank}|${loose(name)}`) || []
        : byName.get(normName(name)) || byLoose.get(loose(name)) || [];
      const one = found.length === 1 ? found[0] : null;
      const code = one ? heroCode(one) : '';
      const why = one ? (seen.has(code) ? 'dup' : '') : found.length ? 'many' : 'unknown';
      if (one) seen.add(code);
      return { path, rank: rank || (one ? one.rank : ''), name, code: why ? '' : code, why };
    });
  }


  // ---------- 🧿 Амулеты (tickets/amulets.md; таблица и тир-лист владельца — claude/systems/game-bot.md, «Амулеты») ----------
  // Числа — для 1 уровня. amulets.json пишет бот из админ-панели; без файла (claude.ai, бот ещё не записал) — эти 17.
  const AMULET_SEED = [
    { id: 'suchonok', name: 'Сучонок', emoji: '🪬', release: 1, bm: 300000, hp: 475000, cost: 277 },
    { id: 'dizantera', name: 'Дизантэра', emoji: '🎖️', release: 2, bm: 900000, hp: 1425000, cost: 880 },
    { id: 'klyk', name: 'Клык', emoji: '🦷', release: 3, bm: 400000, hp: 400000, cost: 370 },
    { id: 'pele', name: 'Пеле', emoji: '🌋', release: 4, bm: 2600000, hp: 4100000, cost: 2640 },
    { id: 'bezzubka', name: 'Беззубка', emoji: '🐲', release: 5, bm: 650000, hp: 950000, cost: 554 },
    { id: 'pozarezets', name: 'Позарезец', emoji: '🔪', release: 6, bm: 2300000, hp: 3700000, cost: 2350 },
    { id: 'paratruper', name: 'Паратрупер', emoji: '📟', release: 7, bm: 2800000, hp: 4500000, cost: 2940 },
    { id: 'hongildon', name: 'Хонгильдон', emoji: '🏯', release: 8, bm: 1900000, hp: 3050000, cost: 1911 },
    { id: 'violet', name: 'Вайолет', emoji: '💜', release: 9, bm: 4300000, hp: 6925000, cost: 4945 },
    { id: 'pulya', name: 'Пуля Огнестрела', emoji: '🔫', release: 10, bm: 4600000, hp: 7300000, cost: 5292 },
    { id: 'gofu', name: 'Гофу', emoji: '🎐', release: 11, bm: 550000, hp: 1000000, cost: 550 },
    { id: 'magatama', name: 'Магатама', emoji: '🦐', release: 12, bm: 2400000, hp: 3100000, cost: 2100 },
    { id: 'omamori', name: 'Омамори', emoji: '🧧', release: 13, bm: 4100000, hp: 8300000, cost: 3750 },
    { id: 'drel', name: 'Ядро-Дрель', emoji: '🌀', release: 14, bm: 4100000, hp: 5825000, cost: 4400 },
    { id: 'ochki', name: 'Очки-Бумеранги', emoji: '🕶️', release: 15, bm: 580000, hp: 1300000, cost: 700 },
    { id: 'semya', name: 'Семя Теней', emoji: '🖤', release: 16, bm: 4500000, hp: 7200000, cost: 4900 },
    { id: 'diablos', name: 'Ядро Диаблоса', emoji: '🩸', release: 17, bm: 550000, hp: 900000, cost: 500 },
  ];
  // Магазин бота: 3 амулета на сезон; последний в списке — «сейчас». Уровень с кнопки магазина хранится, на сайте не показывается.
  const AMULET_SHOP_SEED = [
    { season: 'Лето 2026', items: [{ id: 'magatama', level: 0 }, { id: 'omamori', level: 0 }, { id: 'gofu', level: 0 }] },
    { season: 'Осень 2026', items: [{ id: 'pulya', level: 7 }, { id: 'drel', level: 7 }, { id: 'ochki', level: 7 }] },
    { season: 'Зима 2026/2027', items: [{ id: 'violet', level: 5 }, { id: 'semya', level: 7 }, { id: 'diablos', level: 8 }] },
  ];
  // Тиры владельца (цвет ряда — как на его картинке); порог — БМ за 1 Крио на 1 уровне, «Помойка» — всё ниже.
  const AMULET_TIERS = [
    { id: 'imba', label: 'Имба', color: '#e5484d' },
    { id: 'krut', label: 'Круто', color: '#f2891d' },
    { id: 'norm', label: 'Нормально', color: '#f5c518' },
    { id: 'soydet', label: 'Сойдёт', color: '#9bd13f' },
    { id: 'trash', label: 'Помойка', color: '#3aa856' },
  ];
  const AMULET_THRESHOLDS = { imba: 1090, krut: 1000, norm: 950, soydet: 900 };
  // Цвет кружка — стоимость покупки в 🧊 Крио (легенда владельца; «Очень дорогие» — решение владельца 2026-12-02).
  const AMULET_COST_COLORS = [
    { id: 'red', dot: '🔴', label: 'Очень дорогие', note: 'от 4.5к', min: 4500, color: '#e5484d' },
    { id: 'orange', dot: '🟠', label: 'Дорогие', note: '2.5–4.5к', min: 2500, color: '#f2891d' },
    { id: 'yellow', dot: '🟡', label: 'Средние', note: '1–2.5к', min: 1000, color: '#f5c518' },
    { id: 'green', dot: '🟢', label: 'Дешёвые', note: 'до 1к — новичок может купить при старте игры', min: 0, color: '#3aa856' },
  ];
  const AMULET_MAX_LEVEL = 10;
  const AMULET_STAT_UP = 1.1;   // БМ и ЖВ за уровень
  const AMULET_COST_UP = 1.5;   // цена улучшения за уровень
  const AMULET_MARKET = [1.1, 1.3]; // Чёрный рынок: +10–30 % к цене; выгода — по худшему случаю
  const AMULET_ID_RE = /^[a-z0-9-]{2,24}$/;

  const amuletCostColor = (cost) => AMULET_COST_COLORS.find((c) => Number(cost) >= c.min) || AMULET_COST_COLORS[AMULET_COST_COLORS.length - 1];
  const amuletRatio = (a, key = 'bm') => (a && a.cost > 0 ? a[key] / a.cost : 0);
  const round1 = (x) => Math.round(x * 10) / 10;
  // Тир: ручной, если задан; иначе — по БМ/Крио и порогам.
  function amuletTier(a, thresholds = AMULET_THRESHOLDS) {
    if (a && a.tier && AMULET_TIERS.some((t) => t.id === a.tier)) return a.tier;
    const r = amuletRatio(a);
    const t = { ...AMULET_THRESHOLDS, ...(thresholds || {}) };
    if (r >= t.imba) return 'imba';
    if (r >= t.krut) return 'krut';
    if (r >= t.norm) return 'norm';
    if (r >= t.soydet) return 'soydet';
    return 'trash';
  }
  const amuletTierInfo = (id) => AMULET_TIERS.find((t) => t.id === id) || AMULET_TIERS[AMULET_TIERS.length - 1];

  // Файл → проверенные данные. Плохие записи отбрасываются; пустой или битый файл — начальные 17.
  function amuletData(raw) {
    const src = raw && typeof raw === 'object' && Array.isArray(raw.amulets) ? raw : null;
    const num = (v) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Math.round(Number(v)) : NaN);
    const seen = new Set();
    const amulets = (src ? src.amulets : AMULET_SEED).map((a) => {
      if (!a || typeof a !== 'object') return null;
      const x = {
        id: String(a.id || ''), name: String(a.name || '').trim().slice(0, 40), emoji: String(a.emoji || '').trim().slice(0, 16),
        release: num(a.release), bm: num(a.bm), hp: num(a.hp), cost: num(a.cost),
        tier: AMULET_TIERS.some((t) => t.id === a.tier) ? a.tier : null,
      };
      if (!AMULET_ID_RE.test(x.id) || seen.has(x.id) || !x.name || !(x.cost > 0) || [x.release, x.bm, x.hp].some(Number.isNaN)) return null;
      seen.add(x.id);
      return x;
    }).filter(Boolean);
    if (!amulets.length) return amuletData(null);
    const t = src && src.thresholds && typeof src.thresholds === 'object' ? src.thresholds : {};
    const thresholds = {};
    Object.keys(AMULET_THRESHOLDS).forEach((k) => { const v = Number(t[k]); thresholds[k] = Number.isFinite(v) && v > 0 ? v : AMULET_THRESHOLDS[k]; });
    const shopSrc = src ? (Array.isArray(src.shop) ? src.shop : []) : AMULET_SHOP_SEED;
    const shop = shopSrc.map((s) => {
      if (!s || typeof s !== 'object') return null;
      const season = String(s.season || '').trim().slice(0, 40);
      const items = (Array.isArray(s.items) ? s.items : []).map((i) => ({ id: String((i && i.id) || ''), level: Math.max(0, Math.min(AMULET_MAX_LEVEL, num(i && i.level) || 0)) }))
        .filter((i) => seen.has(i.id)).slice(0, 6);
      return season && items.length ? { season, items } : null;
    }).filter(Boolean);
    return { amulets, thresholds, shop, savedAt: (src && src.savedAt) || null };
  }

  // Строки таблицы: тир, цвет, цена/качество (с 1 знаком — как показывает сайт).
  function amuletRows(data) {
    return data.amulets.map((a) => ({
      ...a, tierId: amuletTier(a, data.thresholds), autoTier: !a.tier, color: amuletCostColor(a.cost).id,
      bmPer: round1(amuletRatio(a, 'bm')), hpPer: round1(amuletRatio(a, 'hp')),
    }));
  }
  // Тир-лист: ряды по порядку тиров, внутри — по БМ/Крио (лучшие слева).
  function amuletTierList(data) {
    const rows = amuletRows(data);
    return AMULET_TIERS.map((t) => ({ ...t, items: rows.filter((r) => r.tierId === t.id).sort((a, b) => amuletRatio(b) - amuletRatio(a) || a.release - b.release) }));
  }
  const AMULET_SORTS = ['release', 'bm', 'hp', 'cost', 'bmPer', 'hpPer'];
  function amuletSort(rows, key = 'release', dir = 0) {
    const k = AMULET_SORTS.includes(key) ? key : 'release';
    const d = dir || (k === 'release' || k === 'cost' ? 1 : -1);
    return rows.slice().sort((a, b) => (a[k] - b[k]) * d || a.release - b.release);
  }

  // Уровни 1–10. Статы ×1.1 за уровень с отбрасыванием дробной части на каждом шаге (так совпадает с игрой: Дизантэра ур. 9 —
  // 1 929 228 БМ); цена шага до ур. L — цена покупки × 1.5^(L−1), округлённо (игра расходится на единицы — game-bot.md).
  function amuletLevels(a) {
    const out = [];
    let bm = a.bm;
    let hp = a.hp;
    let total = 0;
    for (let L = 1; L <= AMULET_MAX_LEVEL; L += 1) {
      if (L > 1) { bm = Math.floor(bm * AMULET_STAT_UP); hp = Math.floor(hp * AMULET_STAT_UP); }
      const step = Math.round(a.cost * AMULET_COST_UP ** (L - 1));
      total += step;
      const prev = out[L - 2];
      const dBm = prev ? bm - prev.bm : bm;
      const dHp = prev ? hp - prev.hp : hp;
      out.push({ level: L, bm, hp, step, total, dBm, dHp, bmPerKrio: round1(dBm / step), hpPerKrio: round1(dHp / step) });
    }
    return out;
  }

  // «Мои амулеты» ↔ строка для облака Telegram: «id:уровень,id:уровень» (только те, что есть).
  function packAmulets(owned) {
    return Object.keys(owned || {}).filter((id) => AMULET_ID_RE.test(id) && owned[id] >= 1).sort()
      .map((id) => `${id}:${Math.min(AMULET_MAX_LEVEL, Math.max(1, Math.round(owned[id])))}`).join(',');
  }
  function unpackAmulets(text) {
    const out = {};
    String(text || '').split(',').forEach((part) => {
      const m = /^([a-z0-9-]{2,24}):(\d{1,2})$/.exec(part.trim());
      if (m && +m[2] >= 1) out[m[1]] = Math.min(AMULET_MAX_LEVEL, +m[2]);
    });
    return out;
  }
  // Что дают свои амулеты: сумма БМ и ЖВ на их уровнях.
  function amuletTotals(data, owned) {
    let bm = 0;
    let hp = 0;
    let count = 0;
    data.amulets.forEach((a) => {
      const L = owned && owned[a.id];
      if (!L) return;
      const lv = amuletLevels(a)[Math.min(AMULET_MAX_LEVEL, L) - 1];
      bm += lv.bm; hp += lv.hp; count += 1;
    });
    return { bm, hp, count };
  }

  const amuletShopNow = (data) => (data.shop.length ? data.shop[data.shop.length - 1] : null);
  // Набор магазина: тиры по порядку, средняя БМ/Крио; лучший и худший из сезонов (сезонов меньше двух — без меток).
  function amuletShopSets(data) {
    const byId = new Map(data.amulets.map((a) => [a.id, a]));
    const sets = data.shop.map((s) => {
      const items = s.items.map((i) => byId.get(i.id)).filter(Boolean).map((a) => ({ ...a, tierId: amuletTier(a, data.thresholds), color: amuletCostColor(a.cost).id }));
      const avg = items.length ? round1(items.reduce((sum, a) => sum + amuletRatio(a), 0) / items.length) : 0;
      return { season: s.season, items, avg, tiers: items.map((a) => amuletTierInfo(a.tierId).label).join(' · ') };
    });
    if (sets.length > 1) {
      const best = sets.reduce((x, y) => (y.avg > x.avg ? y : x));
      const worst = sets.reduce((x, y) => (y.avg < x.avg ? y : x));
      if (best !== worst) { best.best = true; worst.worst = true; }
    }
    return sets;
  }

  // Совет «куда вложить Крио». owned — { id: уровень }; shop — id из «Сейчас в магазине» (обычная цена), остальные — Чёрный рынок
  // (цена ×1.1–1.3, считаем ×1.3). by — 'bm' | 'hp'. Режимы: budget — шаги, пока хватает; goal — до прибавки goal; иначе — limit шагов.
  // Жадно по приросту за 1 Крио: у каждого амулета прирост за Крио с уровнем только падает, поэтому порядок шагов честный;
  // для цели последний шаг — самый дешёвый из закрывающих (путь близок к самому дешёвому, но не перебор всех вариантов).
  function amuletAdvice(data, { owned = {}, shop = [], by = 'bm', budget = 0, goal = 0, limit = 3 } = {}) {
    const key = by === 'hp' ? 'hp' : 'bm';
    const dKey = key === 'hp' ? 'dHp' : 'dBm';
    const inShop = new Set(shop);
    const levels = new Map(data.amulets.map((a) => [a.id, amuletLevels(a)]));
    const at = {};
    data.amulets.forEach((a) => { at[a.id] = Math.min(AMULET_MAX_LEVEL, Math.max(0, Math.round(Number(owned[a.id]) || 0))); });
    const nextOf = (a) => {
      const L = at[a.id];
      if (L >= AMULET_MAX_LEVEL) return null;
      const lv = levels.get(a.id)[L];
      if (L > 0) return { kind: 'up', a, to: L + 1, cost: lv.step, costMax: lv.step, dBm: lv.dBm, dHp: lv.dHp };
      const market = !inShop.has(a.id);
      const costMin = market ? Math.round(a.cost * AMULET_MARKET[0]) : a.cost;
      const costMax = market ? Math.round(a.cost * AMULET_MARKET[1]) : a.cost;
      return { kind: 'buy', a, to: 1, market, cost: costMax, costMin, costMax, dBm: lv.dBm, dHp: lv.dHp };
    };
    const steps = [];
    let left = budget > 0 ? budget : Infinity;
    let gained = 0;
    const bmSum = { bm: 0, hp: 0, cost: 0 };
    for (let guard = 0; guard < data.amulets.length * AMULET_MAX_LEVEL; guard += 1) {
      if (!budget && !goal && steps.length >= limit) break;
      if (goal && gained >= goal) break;
      const cand = data.amulets.map(nextOf).filter((s) => s && s.cost <= left && s[dKey] > 0);
      if (!cand.length) break;
      cand.sort((x, y) => y[dKey] / y.cost - x[dKey] / x.cost || x.cost - y.cost);
      // Цель закрывается одним шагом не дороже лучшего по выгоде — берём самый дешёвый такой шаг, а не крупную покупку.
      const closing = goal ? cand.filter((c) => gained + c[dKey] >= goal).sort((x, y) => x.cost - y.cost)[0] : null;
      const s = closing && closing.cost <= cand[0].cost ? closing : cand[0];
      at[s.a.id] = s.to;
      left -= s.cost;
      gained += s[dKey];
      bmSum.bm += s.dBm; bmSum.hp += s.dHp; bmSum.cost += s.cost;
      steps.push({ kind: s.kind, id: s.a.id, name: s.a.name, emoji: s.a.emoji, to: s.to, market: !!s.market, cost: s.cost, costMin: s.costMin || s.cost, costMax: s.costMax || s.cost, dBm: s.dBm, dHp: s.dHp, per: round1(s[dKey] / s.cost) });
    }
    return { by: key, steps, total: bmSum, reached: goal ? gained >= goal : null, left: budget > 0 ? left : null };
  }

  // Текст для поста в Telegram: тир-лист списком и таблица по порядку выхода (как пост владельца).
  function amuletPostText(data) {
    const ru = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
    const dot = (a) => amuletCostColor(a.cost).dot;
    const lines = ['🧿 Тир-лист амулетов (по цене/качеству 💥 БМ)', ''];
    amuletTierList(data).forEach((t) => { if (t.items.length) lines.push(`${t.label}: ${t.items.map((a) => `${dot(a)}${a.emoji} ${a.name}`).join(', ')}`); });
    lines.push('', `Цвет — стоимость: ${AMULET_COST_COLORS.map((c) => `${c.dot} ${c.label.toLowerCase()} — ${c.note.replace(/ — .*/, '')}`).join(', ')} 🧊 Крио.`, '');
    lines.push('📜 По порядку выпуска:');
    amuletSort(amuletRows(data), 'release').forEach((a) => {
      lines.push(`${a.release}. ${a.emoji} ${a.name} — 💥 ${ru(a.bm)} · ❤️ ${ru(a.hp)} · 🧊 ${ru(a.cost)} · 💥/🧊 ${a.bmPer.toFixed(1)} · ❤️/🧊 ${a.hpPer.toFixed(1)}`);
    });
    lines.push('', 'Числа — для первого уровня амулетов, прогрессия для всех амулетов одинаковая.');
    return lines.join('\n');
  }

  // ---------- ✨ Эволюция героя (tickets/evolution-calc.md): кого выгоднее качать за 🧬 Дублёры ----------
  // Ивент бота: каждое новое очко БМ и ЖВ — 1 очко ивента. Стоимость шага L→L+1: 1→2 = 5, дальше max(прошлый + 1, round(прошлый × r)).
  // Ставки r сверены в игре 2026-12-05 («Синтез: N шт.» на карточках). evolution.json пишет бот из админ-панели; нет файла — эти.
  const EVO_RATES = { F: 1.1, E: 1.11, D: 1.12, C: 1.13, B: 1.14, A: 1.15, S: 1.16, SS: 1.18, SSS: 1.2 };
  const EVO_FIRST = 5;
  const EVO_MAX_LEVEL = 45; // на 45 ур. вместо синтеза «Макс. ур.»
  const EVO_CELL_RE = /^(SSS|SS|S|A|B|C|D|E|F):(\d{1,2})$/;
  const evoRateOk = (r) => Number.isFinite(r) && r > 1 && r <= 3;
  const evoCostOk = (c) => Number.isInteger(c) && c >= 1 && c <= 1e7;
  const evoCellKey = (rank, level) => `${rank}:${level}`;

  // Файл → { rates, cells: { 'D:16': 25 } (поправки админа: шаг 16→17), savedAt }. Плохое отбрасывается.
  function evoData(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const rates = { ...EVO_RATES };
    const r = src.rates && typeof src.rates === 'object' ? src.rates : {};
    Object.keys(EVO_RATES).forEach((k) => { const v = Number(r[k]); if (evoRateOk(v)) rates[k] = v; });
    const cells = {};
    const c = src.cells && typeof src.cells === 'object' && !Array.isArray(src.cells) ? src.cells : {};
    Object.keys(c).forEach((k) => {
      const m = EVO_CELL_RE.exec(k);
      const v = Number(c[k]);
      if (m && +m[2] >= 1 && +m[2] < EVO_MAX_LEVEL && evoCostOk(v)) cells[evoCellKey(m[1], +m[2])] = v;
    });
    return { rates, cells, savedAt: src.savedAt || null };
  }

  // Шаги ранга: [{ from: L, cost, fixed }] для L = 1…44. Поправка заменяет только свою ячейку: формула идёт дальше по своим числам.
  function evoCosts(data, rank) {
    const d = data || evoData(null);
    const r = d.rates[rank] || EVO_RATES[rank];
    if (!r) return [];
    const out = [];
    let prev = 0;
    for (let L = 1; L < EVO_MAX_LEVEL; L += 1) {
      const formula = L === 1 ? EVO_FIRST : Math.max(prev + 1, Math.round(prev * r));
      prev = formula;
      const fix = d.cells[evoCellKey(rank, L)];
      out.push({ from: L, cost: fix || formula, formula, fixed: !!fix });
    }
    return out;
  }

  // Очки ивента за уровень = прирост БМ + прирост ЖВ: floor(0,3 × база) каждого. Со скином статы ×1,15 (как levelFactor) —
  // в самом ивенте не проверено.
  function evoPoints(hero, skin) {
    const k = skin ? SKIN_BONUS : 1;
    const bm = (hero && (hero.baseBm || hero.bm)) || 0;
    const hp = (hero && (hero.baseHp || hero.hp)) || 0;
    return Math.floor(0.3 * bm * k + 1e-9) + Math.floor(0.3 * hp * k + 1e-9);
  }

  const evoLevel = (v) => Math.max(1, Math.min(EVO_MAX_LEVEL, Math.floor(Number(v) || 1)));
  // Прокачка с уровня from до to (tickets/evo-range-calc.md); to ≤ from — шагов нет.
  function evoRange(data, rank, from, to) {
    const a = evoLevel(from);
    const b = Math.max(a, evoLevel(to));
    const steps = evoCosts(data, rank).slice(a - 1, b - 1).map((s) => ({ from: s.from, cost: s.cost, fixed: s.fixed }));
    return { cost: steps.reduce((sum, s) => sum + s.cost, 0), steps };
  }
  // До какого уровня хватит запаса, начиная с from.
  function evoReach(data, rank, from, budget) {
    let to = evoLevel(from);
    let cost = 0;
    evoCosts(data, rank).slice(to - 1).every((s) => {
      if (cost + s.cost > budget) return false;
      cost += s.cost;
      to += 1;
      return true;
    });
    return { to, cost };
  }
  // Строки таблицы: list — [{ key, name, rank, bm, hp, level, skin, ... }]. Польза шага = очки за уровень / стоимость шага.
  // По убыванию пользы; на 45 ур. — в конце.
  function evoRows(data, list) {
    const costs = {};
    const rows = (list || []).filter((x) => x && EVO_RATES[x.rank]).map((x) => {
      if (!costs[x.rank]) costs[x.rank] = evoCosts(data, x.rank);
      const level = evoLevel(x.level);
      const step = level < EVO_MAX_LEVEL ? costs[x.rank][level - 1] : null;
      const points = evoPoints(x, x.skin);
      return { ...x, level, points, cost: step ? step.cost : null, fixed: !!(step && step.fixed), use: step ? points / step.cost : 0 };
    });
    return rows.sort((a, b) => (b.cost ? 1 : 0) - (a.cost ? 1 : 0) || b.use - a.use || (a.cost || 0) - (b.cost || 0) || String(a.name).localeCompare(String(b.name), 'ru'));
  }

  // План на запас Дублёров: раз за разом шаг с наибольшей пользой из тех, на что хватает; 45 ур. — предел.
  // У каждого героя польза с уровнем только падает (очки те же, цена растёт), поэтому жадный порядок честный.
  // → { heroes: [{ key, name, rank, from, to, cost, points }] в порядке первого шага, steps, cost, points, left }.
  function evoPlan(data, list, budget) {
    let left = Math.max(0, Math.floor(Number(budget) || 0));
    const rows = evoRows(data, list).filter((r) => r.cost && r.points > 0);
    const costs = {};
    rows.forEach((r) => { if (!costs[r.rank]) costs[r.rank] = evoCosts(data, r.rank); });
    const at = rows.map((r) => r.level);
    const byRow = new Map();
    let steps = 0;
    let cost = 0;
    let points = 0;
    for (;;) {
      let best = -1;
      let bestCost = 0;
      let bestUse = 0;
      rows.forEach((r, i) => {
        if (at[i] >= EVO_MAX_LEVEL) return;
        const c = costs[r.rank][at[i] - 1].cost;
        if (c > left) return;
        const use = r.points / c;
        if (best < 0 || use > bestUse || (use === bestUse && c < bestCost)) { best = i; bestCost = c; bestUse = use; }
      });
      if (best < 0) break;
      const r = rows[best];
      if (!byRow.has(best)) byRow.set(best, { key: r.key, name: r.name, rank: r.rank, skin: !!r.skin, from: at[best], to: at[best], cost: 0, points: 0 });
      const h = byRow.get(best);
      at[best] += 1;
      h.to = at[best];
      h.cost += bestCost;
      h.points += r.points;
      left -= bestCost;
      cost += bestCost;
      points += r.points;
      steps += 1;
    }
    return { heroes: [...byRow.values()], steps, cost, points, left };
  }

  return {
    CAL_KINDS, CAL_SOON, CAL_PAST, CAL_LANES, calItems, calCards, calMonth, calMonthShift, calMonthRange, calClampMonth, calMonthTitle, calSplitTitle, calDayCards, calToday, calAdd, calDiff, calWeekday, calKindOf, calRangeText, parseCalendarLine, calendarEvents, calOccurrences, calendarGroups, calNext, gameNowText, liveLeftText, startSteps, calEventSummary, cupSeasonPlayer,
    TAG_ORDER, TAG_MANUAL, TAG_COLORS, TAG_COLOR_NAMES, TAG_INFO, TAG_TEXT_MAX, cleanCustomTag, isOneEmoji, tagMap, twinMain, twinsOf, playerTags, mainBadge, visitKey, DEVICE_KEY, deviceMark, PRIVACY_TEXT,
    bannerFor, bannersOf, bannerVersion, bannerHist, parseBannerHistCode, bannerHistCode, BHIST_MAX, createSound, squadPool, pickRuns, seededRate, createPickJob, skinOnlyStrong, leveledHero, cardLevels, rankLevels, LEVEL_MAX, cleanLevel, packLevels, unpackLevels, levelsFromIds, renameLevels, myHeroLevel, todayPick, duelPicks, todayBest, easyOrder, stormDamage, stormTop, PICK,
    deriveHeroes, numberedHeroes, offTopHeroes, groupCacheKey, runsForGroup, hasEqualScores, offTopRow, collectGroupRows, groupError,
    packGroupResult, unpackGroupResult, cacheHash, heroId, heroCode, packCollection, unpackCollection, unpackSkinOnly, collectionCounts, codeOfId, planRename, renameImpact, renameMap, renameAllowed, renameLookup, renameText, renameDone, renameLocal, chunkText, hitsToKill, seasonNews,
    RECORD_EVENTS, RECORD_UNITS, recordEventInfo, detectRecordEvent,
    PLAN_EVENTS, PLAN_RANKS, PLAN_STORM_RANKS, PLAN_FIRST_SEASON, planSeason, planSeasonOf, planSeasonShift, planLayout, planDates, planRangeText, planCell, planEmpty, planNormalize, planTitle, planKeyOf, planCheck, planFill, planEvents, planPostText, planParse,
    parseRecordLines, parseEventMessage, parsePlayerCell, periodEnd, recordLeaders, recordScore, recordPlayerKey, recordEventKey, playerRecords, cleanRecordName, sortRecordEvents,
    legendOwnerId, playerDirectory, playerProfile, hallOfFame, gameNickMap, playerMatches, resolvePlayerKey,
    AVATAR_FIG_NAMES, AVATAR_COLORS, AVATAR_FIG_COLORS, avatarCode, parseAvatarCode, avatarSeedCode, avatarPreset, PROFILE_DEFAULTS, profileMap, profileOf, parseBpos, bposFrameH, profileStartCode, parseProfileCode, parseTiles, FAV_MAX, parseFav, favString, favStartCode, parseFavCode, favOwned, favConfirm, favCards, ownSkinName, ownLevel, skinPicOf, fanOffset, heroNameParts, favCandidates, profileTiles, profileBadges, TILE_LABELS, TILE_CODES, TILE_MAX,
    pullScope, pullPlayer, pullLuck, luckPercentile, luckPctText, pullHeroIds, pullAutoMark, packPullMarks, unpackPullMarks, cardImages, versionPic, cardOwned, cardSkinOnly, cardOwnedCounts, cardAutoMark, cardSkinOnlyMark, titleProgress, sortTitleProgress, titleSummary, confirmedHeroIds,
    TOP_TIERS, tierOf, tierRows,
    NAV_GROUPS, navGroups, navGroupOf, homeFeed, feedTime, plural, cardCounts, cardCatalog, artHunt, artQuery, ratings, cardCredits,
    STAT_TIERS, statsFor, statsSections, statsNote, sectionCaption, statsTableHtml, statsHtml, statsText,
    CLASS_ICONS, SKIN_MARK, EVENT_MARK, exportTitle, exportCaption, exportCells, exportMessages, exportHtml, exportArticles, exportNote, limitPlaces,
    CLASSES, RANKS, DEFAULTS, NO_TITLE, SKIN_BONUS, CURRENT_RULES, CHAIN_NEXT, seasonRules, chainBonus, fight, duel, plainFight, formulaScore,
    createPairRates, seededDice, levelFactor, toBase, parseMessages, parseDetailed, catalogCounts,
    normName, sameName, titleDocId, planImport, removeDuplicates, matchSeason, skinVersion, seatOffTop, sharedPlaces,
    sortTitles, planTitleMove, cleanCalcSettings, parseBackupFile, zipEntries, cardImportMatch,
    AMULET_SEED, AMULET_SHOP_SEED, AMULET_TIERS, AMULET_THRESHOLDS, AMULET_COST_COLORS, AMULET_MAX_LEVEL, AMULET_MARKET, AMULET_SORTS, AMULET_ID_RE, amuletCostColor, amuletRatio, amuletTier, amuletTierInfo, amuletData, amuletRows, amuletTierList, amuletSort, amuletLevels, packAmulets, unpackAmulets, amuletTotals, amuletShopNow, amuletShopSets, amuletAdvice, amuletPostText,
    EVO_RATES, EVO_FIRST, EVO_MAX_LEVEL, evoData, evoCosts, evoRange, evoReach, evoPoints, evoRows, evoPlan,
  };
});
