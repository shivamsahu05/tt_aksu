/**
 * Subject-aware Lab Room suggestion & prioritization utilities for Smart Room Allocator.
 * Matches subjects to compatible lab types across buildings (e.g., Chemistry -> Chemistry Lab in B Block)
 * and strictly filters out incompatible lab domains (e.g., Computer or Agriculture labs for Chemistry).
 */
import { formatFloorShort } from './roomsExcelExport';

const BOUNDARY_TOKENS = new Set([
    'ai', 'ml', 'os', 'ee', 'me', 'ce', 'ct', 'ag', 'it', 'cs',
    'cse', 'bca', 'mca', 'bac', 'bbb', 'eee', 'ece', 'bee', 'cad', 'cam', 'mpw',
    'adm', 'oop', 'ids', 'iot', 'evs', 'bmt', 'bmlt', 'dmlt', 'pms', 'che', 'phy',
    'des', 'aef', 'mne', 'ssd', 'vlsi', 'dbms', 'pmds', 'ds-c', 'erpw', 'osncb',
    'vapt', 'ftir', 'aids', 'aiml', 'csae', 'bcail', 'ctt', '.net', 'php', 'sql',
    'pl/sql', 'c++', 'mine', 'soil', 'crop', 'seed', 'chem', 'bio', 'art'
]);

const SUBJECT_DOMAIN_RULES = [
    {
        id: 'computer',
        subjectKeywords: [
            'computer', 'csae', 'cse', 'bca', 'mca', 'bcail', 'ai', 'aids', 'aiml',
            'artificial intelligence', 'machine learning', 'deep learning', 'data science',
            'data structure', 'data warehouse', 'data mining', 'ds-c', 'pmds', 'dbms',
            'database', 'sql', 'pl/sql', 'python', 'java', 'c++', 'oop', 'object oriented',
            'programming', 'coding', 'web', 'software', 'agile', 'adm', 'operating system',
            'os', 'osncb', 'linux', 'network', 'cloud', 'cyber', 'vapt', 'penetration',
            'cryptograph', 'blockchain', 'block chain', 'big data', 'hadoop', 'algorithm',
            'iot', 'robotics', 'autonomous', 'ids', 'soft computing', 'statistical thinking',
            'ct & t', 'ctt', 'compiler', 'graphics', 'multimedia', '.net', 'dot net',
            'php', 'react', 'android', 'mobile application', 'mobile computing',
            'information technology', 'erpw'
        ],
        roomKeywords: [
            'computer', 'computing', 'csae', 'cse', 'bca', 'mca', 'bac', 'software',
            'program', 'network', 'cyber', 'linux', 'coding', 'data science', 'ai lab',
            'ml lab', 'it lab'
        ],
        deptKeywords: ['computer', 'cse', 'bac', 'bca', 'mca']
    },
    {
        id: 'chemistry',
        subjectKeywords: [
            'chem', 'chemistry', 'chemical', 'organic chemistry', 'inorganic chemistry',
            'analytical chemistry', 'physical chemistry', 'engineering chemistry', 'polymer'
        ],
        roomKeywords: ['chem', 'chemistry', 'chemical'],
        deptKeywords: ['chemistry', 'che']
    },
    {
        id: 'biotechnology',
        subjectKeywords: [
            'biotech', 'biotechnology', 'microbio', 'biochem', 'genetics',
            'molecular', 'bioinformatics', 'fermentation', 'cell biology',
            'immunology', 'botany', 'zoology', 'life science', 'biology'
        ],
        roomKeywords: ['biotech', 'biotechnology', 'microbio', 'life science', 'botany', 'zoology', 'molecular'],
        deptKeywords: ['biotechnology']
    },
    {
        id: 'physics',
        subjectKeywords: ['physics', 'optics', 'laser', 'applied physics', 'engineering physics', 'quantum'],
        roomKeywords: ['physics', 'optics', 'laser'],
        deptKeywords: ['physics', 'phy']
    },
    {
        id: 'paramedical',
        subjectKeywords: [
            'paramedical', 'first aid', 'bmlt', 'dmlt', 'mlt', 'hematology',
            'histopathology', 'clinical', 'radiology', 'physiotherapy', 'nursing',
            'optometry', 'operation theatre', 'blood bank'
        ],
        roomKeywords: ['paramedical', 'first aid', 'pathology', 'hematology', 'clinical', 'mlt'],
        deptKeywords: ['paramedical', 'pms']
    },
    {
        id: 'pharmacy',
        subjectKeywords: [
            'pharmacy', 'pharma', 'pharmacology', 'pharmaceutics', 'anatomy', 'dispensing',
            'pharmacognosy', 'pharmaceutical', 'medicinal chemistry', 'toxicology'
        ],
        roomKeywords: ['pharmacy', 'pharma', 'pharmacology', 'pharmaceutics', 'pharmacognosy'],
        deptKeywords: ['pharmacy', 'pharm']
    },
    {
        id: 'agriculture',
        subjectKeywords: [
            'agriculture', 'agricultural', 'agronomy', 'horticulture', 'crop', 'plant',
            'entomology', 'plant pathology', 'phytopathology', 'seed', 'dairy', 'soil',
            'forestry', 'irrigation', 'farm', 'food tech', 'food technology', 'post harvest',
            'floriculture', 'pomology', 'olericulture', 'agst', 'agron', 'horti'
        ],
        roomKeywords: [
            'agriculture', 'agricultural', 'agronomy', 'horticulture', 'soil', 'crop',
            'entomology', 'seed', 'dairy', 'food', 'agst', 'ftir'
        ],
        deptKeywords: ['agriculture', 'horticulture', 'soil science', 'aef', 'ag']
    },
    {
        id: 'mining',
        subjectKeywords: [
            'mining engineering', 'surface mining', 'underground mining',
            'rock mechanics', 'mineral processing', 'mine ventilation', 'drilling', 'blasting'
        ],
        roomKeywords: ['mining', 'mine', 'mineral', 'rock'],
        deptKeywords: ['mining', 'mne']
    },
    {
        id: 'electrical',
        subjectKeywords: [
            'electrical', 'electronics', 'electronic', 'eee', 'ece', 'circuit', 'digital',
            'analog', 'microprocessor', 'microcontroller', 'power system', 'electrical machine',
            'control system', 'signal', 'instrumentation', 'vlsi', 'embedded', 'bee',
            'basic electrical', 'switchgear', 'measurement'
        ],
        roomKeywords: [
            'electrical', 'electronics', 'power lab', 'eee', 'ece', 'circuit', 'digital',
            'analog', 'microprocessor', 'vlsi', 'embedded'
        ],
        deptKeywords: ['electrical', 'electronics', 'eee', 'ece']
    },
    {
        id: 'mechanical_workshop',
        subjectKeywords: [
            'mechanical', 'workshop', 'manufacturing', 'mpw', 'thermo', 'fluid', 'cad', 'cam',
            'lathe', 'welding', 'carpentry', 'fitting', 'foundry', 'machine drawing',
            'engineering graphics', 'engg graphics', 'automobile', 'ic engine',
            'heat transfer', 'kinematics'
        ],
        roomKeywords: ['mechanical', 'workshop', 'manufacturing', 'mpw', 'thermo', 'fluid', 'cad', 'cam', 'auto', 'machine shop'],
        deptKeywords: ['mechanical']
    },
    {
        id: 'civil_cement',
        subjectKeywords: [
            'civil', 'cement', 'concrete', 'surveying', 'survey', 'geotech', 'structural',
            'hydraulics', 'transportation', 'material testing', 'bmt', 'building material',
            'clinker', 'kiln'
        ],
        roomKeywords: ['civil', 'cement', 'concrete', 'survey', 'geotech', 'structural', 'hydraulics', 'material'],
        deptKeywords: ['civil', 'cement']
    },
    {
        id: 'environmental',
        subjectKeywords: ['environmental', 'evs', 'ecology', 'pollution', 'waste management', 'biodiversity'],
        roomKeywords: ['environmental', 'ecology', 'pollution', 'water testing'],
        deptKeywords: ['environmental']
    },
    {
        id: 'design',
        subjectKeywords: ['fashion', 'design', 'garment', 'textile', 'apparel', 'pattern making', 'draping', 'sewing'],
        roomKeywords: ['fashion', 'design', 'garment', 'textile', 'apparel'],
        deptKeywords: ['design', 'des']
    },
    {
        id: 'music',
        subjectKeywords: ['music', 'vocal', 'instrumental', 'tabla', 'sitar', 'kathak'],
        roomKeywords: ['music', 'vocal', 'instrumental'],
        deptKeywords: ['music']
    },
    {
        id: 'fine_art_performing',
        subjectKeywords: ['fine art', 'painting', 'sculpture', 'sketching', 'drawing', 'dance', 'drama', 'theatre', 'performing art'],
        roomKeywords: ['fine art', 'performing art', 'dance', 'drama', 'theatre', 'studio'],
        deptKeywords: ['performing arts', 'department of art', 'art']
    },
    {
        id: 'yoga',
        subjectKeywords: ['yoga', 'asana', 'pranayama', 'naturopathy'],
        roomKeywords: ['yoga', 'naturopathy'],
        deptKeywords: ['yoga']
    },
    {
        id: 'management_commerce_law',
        subjectKeywords: [
            'moot court', 'tally', 'accounting', 'commerce', 'communication skill',
            'soft skill', 'aptitude', 'matlab', 'microteaching', 'lesson plan',
            'social work', 'case work', 'english', 'language'
        ],
        roomKeywords: ['language', 'communication', 'moot court', 'tally', 'commerce', 'teaching', 'math', 'ssd'],
        deptKeywords: ['management', 'commerce', 'law', 'education', 'social work', 'mathematics', 'ssd']
    }
];

const matchesAnyKeyword = (text, keywords) => {
    if (!text || !keywords?.length) return false;
    const lower = text.toLowerCase();
    return keywords.some(kw => {
        if (kw.length <= 3 || BOUNDARY_TOKENS.has(kw) || /[^a-z0-9\s]/.test(kw)) {
            const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, 'i').test(lower);
        }
        return lower.includes(kw);
    });
};

const getMatchedDomainsForSubject = (subject, ownerDeptText = '') => {
    const subText = `${subject?.full_name || ''} ${subject?.short_code || ''}`;
    const explicit = SUBJECT_DOMAIN_RULES.filter(rule => matchesAnyKeyword(subText, rule.subjectKeywords));
    if (explicit.length > 0) return explicit;
    // If subject name is generic (e.g., "Major Project Lab", "Evaluation of Internship Lab", "Swayam"),
    // infer domain from the owning department so it matches that department's labs.
    if (ownerDeptText) {
        return SUBJECT_DOMAIN_RULES.filter(rule => matchesAnyKeyword(ownerDeptText, rule.deptKeywords));
    }
    return [];
};

// 8 slots/day = 4 consecutive 2-slot lab blocks/day × 6 days = 24 max blocks/week per lab room
export const MAX_WEEKLY_LAB_BLOCKS = 24;
const MAX_COMFORTABLE_WEEKLY_LABS = 21;

export const getSubjectWeeklyLabBlocks = (subject) => {
    const p = Number(subject?.p_credit);
    if (!Number.isFinite(p) || p <= 0) return 1;
    return Math.max(1, Math.round(p));
};

export const rankLabRoomsForSubject = ({
    subject,
    item,
    allLabRooms = [],
    departments = [],
    sectionUsedLabRooms = new Set(),
    usedLabRooms = null,
    adjLabStrength = 0
}) => {
    const labOnlyRooms = allLabRooms.filter(r => r.room_type === 'lab');
    if (labOnlyRooms.length === 0) return [];

    const subjectWeeklyBlocks = getSubjectWeeklyLabBlocks(subject);

    const effectiveClassBuildingId = item?.building_id || item?.class_building_id || item?.dept_building_id || null;
    const ownerDept = departments.find(d => Number(d.id) === Number(subject?.department_id || item?.department_id));
    const ownerDeptText = `${ownerDept?.name || ''} ${ownerDept?.short_code || ''} ${item?.dept_short_code || ''}`;
    const matchedDomains = getMatchedDomainsForSubject(subject, ownerDeptText);
    const subjectDomainIds = new Set(matchedDomains.map(d => d.id));

    const scored = labOnlyRooms.map(r => {
        const deptIds = Array.isArray(r.department_ids) && r.department_ids.length > 0
            ? r.department_ids.map(Number)
            : (r.department_id ? [Number(r.department_id)] : []);
        const isShared = deptIds.length === 0;
        const isOwnDept = item?.department_id ? deptIds.includes(Number(item.department_id)) : false;

        const roomDeptText = `${r.department_name || ''} ${r.department_short_code || ''}`;
        const roomLabelText = `${r.room_number || ''} ${r.lab_type || ''}`;

        const explicitRoomDomains = SUBJECT_DOMAIN_RULES.filter(rule => matchesAnyKeyword(roomLabelText, rule.roomKeywords));
        const deptRoomDomains = SUBJECT_DOMAIN_RULES.filter(rule => matchesAnyKeyword(roomDeptText, rule.deptKeywords));

        const exactLabMatch = matchedDomains.length > 0 && explicitRoomDomains.some(d => subjectDomainIds.has(d.id));
        const deptDomainMatch = matchedDomains.length > 0 && explicitRoomDomains.length === 0 && deptRoomDomains.some(d => subjectDomainIds.has(d.id));
        const isDomainMatch = exactLabMatch || deptDomainMatch;

        // Detect clear domain conflicts:
        // 1) Room has an explicit lab_type/room_number domain that does NOT match this subject's domain (e.g. Computer or Agriculture lab for Chemistry)
        // 2) Room is untagged (no lab_type domain), belongs to another dept whose domain does NOT match this subject
        const hasExplicitMismatch = matchedDomains.length > 0 && explicitRoomDomains.length > 0 && !exactLabMatch;
        const hasDeptMismatch = matchedDomains.length > 0 && explicitRoomDomains.length === 0 && deptRoomDomains.length > 0 && !deptDomainMatch && !isShared;
        const isIncompatible = hasExplicitMismatch || hasDeptMismatch;

        // Priority tier (lower = higher priority):
        // 0: Exact subject lab_type/room match (own dept, shared, or cross-dept e.g. B-Block Chemistry Lab)
        // 1: Domain match inferred from department (for untagged labs)
        // 2: Generic own-dept lab (only when compatible / untagged)
        // 3: Generic shared lab (only when compatible / untagged)
        let tier = 4;
        if (exactLabMatch) tier = 0;
        else if (deptDomainMatch) tier = 1;
        else if (isOwnDept && !isIncompatible) tier = 2;
        else if (isShared && !isIncompatible) tier = 3;

        const cap = Number(r.capacity) || 0;
        const hasCapacity = cap > 0;
        const capFit = hasCapacity && cap >= adjLabStrength;
        const sameBuilding = Boolean(effectiveClassBuildingId && Number(r.building_id) === Number(effectiveClassBuildingId));
        const unusedInSection = !sectionUsedLabRooms.has(String(r.id)) && !sectionUsedLabRooms.has(r.id);
        const liveUsage = usedLabRooms
            ? (usedLabRooms.get(String(r.id)) ?? 0)
            : (Number(r.lab_allocation_count) || 0);
        const wouldExceedMax = (liveUsage + subjectWeeklyBlocks) > MAX_WEEKLY_LAB_BLOCKS;
        const isOverloaded = liveUsage >= MAX_COMFORTABLE_WEEKLY_LABS;

        return {
            room: {
                ...r,
                _isSubjectMatch: Boolean(isDomainMatch),
                _isCrossDept: Boolean(!isShared && !isOwnDept)
            },
            isDomainMatch,
            isIncompatible,
            isOwnDept,
            isShared,
            tier,
            capFit,
            hasCapacity,
            wouldExceedMax,
            isOverloaded,
            sameBuilding,
            unusedInSection,
            usageCount: liveUsage,
            capacity: cap
        };
    });

    // Strict domain filtering:
    // 1. Always drop incompatible labs (Computer/Agriculture labs will NEVER appear for Chemistry, and vice versa).
    const compatibleRooms = scored.filter(entry => !entry.isIncompatible);

    // 2. If domain-matching labs exist anywhere on campus (e.g. Chemistry Lab in B Block), show ONLY those matching labs!
    const domainMatchedRooms = compatibleRooms.filter(entry => entry.isDomainMatch);
    let candidates = [];
    if (matchedDomains.length > 0) {
        if (domainMatchedRooms.length > 0) {
            candidates = domainMatchedRooms;
        } else {
            // Fallback only to truly generic (untagged) own-dept or shared labs if no domain lab exists anywhere
            candidates = compatibleRooms.filter(entry => entry.isOwnDept || entry.isShared);
        }
    } else {
        candidates = compatibleRooms.filter(entry => entry.isOwnDept || entry.isShared);
        if (candidates.length === 0) candidates = compatibleRooms;
    }

    candidates.sort((a, b) => {
        if (a.tier !== b.tier) return a.tier - b.tier;
        // Hard weekly capacity guard: never overload a lab beyond 24 weekly 2-slot blocks while another compatible lab has room
        if (a.wouldExceedMax !== b.wouldExceedMax) return a.wouldExceedMax ? 1 : -1;
        if (a.capFit !== b.capFit) return a.capFit ? -1 : 1;
        if (a.hasCapacity !== b.hasCapacity) return a.hasCapacity ? -1 : 1;

        if (!a.capFit && !b.capFit) {
            // Class exceeds every lab's capacity (e.g., 91, 120, 150 students):
            // NEVER pick a small lab (e.g. 48-seat B7) just because its usage count is lower.
            // Stay in the largest capacity bracket (e.g. 80-seat B4/B19) and balance within it.
            if (a.sameBuilding !== b.sameBuilding) return a.sameBuilding ? -1 : 1;
            if (a.isOwnDept !== b.isOwnDept) return a.isOwnDept ? -1 : 1;
            const bktA = Math.floor(a.capacity / 15);
            const bktB = Math.floor(b.capacity / 15);
            if (bktA !== bktB) return bktB - bktA;
            if (a.isOverloaded !== b.isOverloaded) return a.isOverloaded ? 1 : -1;
            const effA = a.usageCount + (a.unusedInSection ? 0 : 2);
            const effB = b.usageCount + (b.unusedInSection ? 0 : 2);
            if (effA !== effB) return effA - effB;
            if (a.usageCount !== b.usageCount) return a.usageCount - b.usageCount;
            if (a.unusedInSection !== b.unusedInSection) return a.unusedInSection ? -1 : 1;
            return b.capacity - a.capacity;
        }

        if (a.sameBuilding !== b.sameBuilding) return a.sameBuilding ? -1 : 1;
        if (a.isOwnDept !== b.isOwnDept) return a.isOwnDept ? -1 : 1;
        if (a.isOverloaded !== b.isOverloaded) return a.isOverloaded ? 1 : -1;
        // Prioritize Smart/Project Labs for First Year, AIML, and Second Year students cleanly while keeping load balanced
        const prioritizeSmartLab = isFirstYearClass(item) || isAimlClass(item) || isSecondYearClass(item);
        const smartBonusA = (prioritizeSmartLab && isProjectOrSmartRoom(a.room) && a.usageCount < MAX_WEEKLY_LAB_BLOCKS) ? -3 : 0;
        const smartBonusB = (prioritizeSmartLab && isProjectOrSmartRoom(b.room) && b.usageCount < MAX_WEEKLY_LAB_BLOCKS) ? -3 : 0;
        // Strongly prefer spreading a class's lab subjects across different lab rooms (e.g. B17, B4, B19)
        // while keeping soft jumbo headroom when smaller labs still have plenty of weekly slots.
        const effA = a.usageCount + (a.unusedInSection ? 0 : 8) + ((adjLabStrength <= 50 && a.capacity >= 75) ? 2 : 0) + smartBonusA;
        const effB = b.usageCount + (b.unusedInSection ? 0 : 8) + ((adjLabStrength <= 50 && b.capacity >= 75) ? 2 : 0) + smartBonusB;
        if (effA !== effB) return effA - effB;
        if (a.usageCount !== b.usageCount) return a.usageCount - b.usageCount;
        if (a.unusedInSection !== b.unusedInSection) return a.unusedInSection ? -1 : 1;
        return a.capacity - b.capacity;
    });

    return candidates.map(c => c.room);
};

export const getRoomFloorRank = (room) => {
    if (!room) return 9;
    const rawFloor = String(room.floor || '').trim().toLowerCase();
    if (rawFloor) {
        if (/basement|\bbf\b|\blgf\b/.test(rawFloor)) return -1;
        if (rawFloor.includes('ground') || rawFloor === 'g' || rawFloor === 'gf' || rawFloor === '0') return 0;
        if (rawFloor.includes('first') || rawFloor === '1' || rawFloor === '1st' || rawFloor === 'ff') return 1;
        if (rawFloor.includes('second') || rawFloor === '2' || rawFloor === '2nd' || rawFloor === 'sf') return 2;
        if (rawFloor.includes('third') || rawFloor === '3' || rawFloor === '3rd' || rawFloor === 'tf') return 3;
        if (rawFloor.includes('fourth') || rawFloor === '4' || rawFloor === '4th' || rawFloor === '4f') return 4;
        if (rawFloor.includes('fifth') || rawFloor === '5' || rawFloor === '5th' || rawFloor === '5f') return 5;
        if (rawFloor.includes('sixth') || rawFloor === '6' || rawFloor === '6th' || rawFloor === '6f') return 6;
        if (rawFloor.includes('top')) return 5;
    }
    const num = String(room.room_number || '').trim().toUpperCase();
    const ch = num.charAt(0);
    if (ch === 'A') return 0; // Ground floor (A1..A17)
    if (ch === 'B') return 1; // First floor (B1..B20)
    if (ch === 'C') return 2; // Second floor (C1..C20)
    if (ch === 'D') return 3; // Third / Upper floor (D1..D11)
    if (ch === 'E') return 4; // Fourth / Top floor
    if (ch === 'H') return 5; // Fifth / Hall (H1..H7)
    const numMatch = num.match(/^(\d{1,3})/);
    if (numMatch && numMatch[1].length >= 3) {
        const hundreds = parseInt(numMatch[1][0], 10);
        if (!isNaN(hundreds)) return Math.min(6, hundreds);
    }
    return 1;
};

export const getFloorLabel = (room) => {
    if (!room) return '';
    const rawFloor = String(room.floor || '').trim();
    if (rawFloor) {
        const short = formatFloorShort(rawFloor);
        if (short) return short;
    }
    const rank = getRoomFloorRank(room);
    if (rank === -1) return 'BF';
    if (rank === 0) return 'GF';
    if (rank === 1) return 'FF';
    if (rank === 2) return 'SF';
    if (rank === 3) return 'TF';
    if (rank === 4) return '4F';
    if (rank === 5) return '5F';
    if (rank >= 6) return '6F';
    return '';
};

export const isFirstYearClass = (item) => {
    if (!item) return false;
    const sem = parseInt(item.semester, 10);
    if (isNaN(sem) || sem <= 0) return false;
    if (item.term_type === 'yearly') return sem === 1;
    return sem <= 2;
};

export const isSecondYearClass = (item) => {
    if (!item) return false;
    const sem = parseInt(item.semester, 10);
    if (isNaN(sem) || sem <= 0) return false;
    if (item.term_type === 'yearly') return sem === 2;
    return sem === 3 || sem === 4;
};

export const isAimlClass = (item) => {
    if (!item) return false;
    const text = `${item.program_name || ''} ${item.display_name || ''}`;
    return /ai\s*\/?\s*ml|aiml|artificial\s*intelligence.*machine\s*learning/i.test(text);
};

export const isProjectOrSmartRoom = (room) => {
    if (!room) return false;
    if (Number(room.is_smart_room) === 1 || room.is_smart_room === true) return true;
    return /\bproject\b/i.test(`${room.room_number || ''} ${room.lab_type || ''}`);
};

export const getClassAllocationPriorityRank = (item) => {
    const firstYr = isFirstYearClass(item);
    const secondYr = isSecondYearClass(item);
    const aiml = isAimlClass(item);
    if (firstYr && aiml) return 0; // First Year AIML highest priority
    if (firstYr) return 1;         // First Year -> Ground/1st floor + Smart Rooms
    if (aiml) return 2;            // AIML classes -> Project / Smart Rooms
    if (secondYr) return 3;        // Second Year -> Remaining Smart Rooms
    return 4;                      // Senior Years -> Upper floors comfortably
};

export const sortClassesForRoomPriority = (items = []) => {
    return [...items].sort((a, b) => {
        const pA = getClassAllocationPriorityRank(a);
        const pB = getClassAllocationPriorityRank(b);
        if (pA !== pB) return pA - pB;
        return (b.student_strength || 0) - (a.student_strength || 0);
    });
};

/**
 * Computes load-balanced lab room suggestions across all sections/merged-groups in a batch
 * so classes and lab subjects are divided evenly across all capacity-fitting labs instead of
 * overloading a single lab (e.g., B4) while leaving other labs idle.
 */
export const buildBalancedLabSuggestionsMap = ({
    items = [],
    labRooms = [],
    rooms = [],
    labSubjects = [],
    departments = [],
    normalizeSubjectName
}) => {
    const candidateLabRooms = labRooms.length > 0 ? labRooms : rooms.filter(r => r.room_type === 'lab');
    const usedLabRooms = new Map();
    candidateLabRooms.forEach(r => {
        usedLabRooms.set(String(r.id), Number(r.lab_allocation_count) || 0);
    });

    const perItemSubjects = new Map();
    const perItemUsedSet = new Map();

    // 1. Collect lab subjects per item (respecting merged groups) & subtract their existing DB saves from usedLabRooms
    items.forEach(item => {
        perItemUsedSet.set(item.id, new Set());
        if (item.mode === 'Online' || (item.student_strength || 0) === 0) {
            perItemSubjects.set(item.id, []);
            return;
        }

        const strength = item.student_strength || 0;
        const itemLabSubjects = [];

        if (!item.isMergedGroup) {
            const raw = labSubjects.filter(sub =>
                sub.program_name === item.program_name &&
                sub.semester === item.semester &&
                (!sub.department_id || Number(sub.department_id) === Number(item.department_id)) &&
                (sub.section_id === null || sub.section_id === item.id)
            );
            const seen = new Set();
            for (const sub of raw) {
                if (!seen.has(sub.id)) {
                    seen.add(sub.id);
                    itemLabSubjects.push({ subject: sub, strength, originalIds: [sub.id] });
                }
            }
        } else {
            const labMap = {};
            item.originalSections.forEach(sec => {
                const raw = labSubjects.filter(sub =>
                    sub.program_name === sec.program_name &&
                    sub.semester === sec.semester &&
                    (!sub.department_id || Number(sub.department_id) === Number(sec.department_id)) &&
                    (sub.section_id === null || sub.section_id === sec.id)
                );
                const seen = new Set();
                for (const sub of raw) {
                    if (!seen.has(sub.id)) {
                        seen.add(sub.id);
                        const norm = normalizeSubjectName(sub.full_name);
                        const sameProgInGroup = item.originalSections.filter(os => os.program_name === sec.program_name).length;
                        const secSuffix = (sameProgInGroup > 1 && sec.section_name)
                            ? ` ${sec.section_name}`
                            : (sec.section_name && sec.section_name.toUpperCase() !== 'A' ? ` ${sec.section_name}` : '');
                        const secLabel = `${sec.semester ? sec.semester + ' ' : ''}${sec.program_name || ''}${secSuffix}`.trim();
                        if (!labMap[norm]) {
                            labMap[norm] = { subject: { ...sub }, totalStrength: 0, sectionsCount: 0, originalIds: new Set(), ownerLabels: [] };
                        } else if (!labMap[norm].subject.saved_room_id && sub.saved_room_id) {
                            labMap[norm].subject = { ...labMap[norm].subject, saved_room_id: sub.saved_room_id };
                        }
                        labMap[norm].totalStrength += (sec.student_strength || 0);
                        labMap[norm].sectionsCount += 1;
                        labMap[norm].originalIds.add(sub.id);
                        if (secLabel && !labMap[norm].ownerLabels.includes(secLabel)) {
                            labMap[norm].ownerLabels.push(secLabel);
                        }
                    }
                }
            });
            Object.values(labMap).forEach(labObj => {
                itemLabSubjects.push({
                    subject: labObj.subject,
                    strength: labObj.totalStrength,
                    sectionsCount: labObj.sectionsCount,
                    ownerLabels: labObj.ownerLabels,
                    originalIds: Array.from(labObj.originalIds),
                    sectionForLab: null
                });
            });
        }

        // Avoid double-counting saved rooms already belonging to the currently displayed sections
        // (including per-subject/per-section rows inside merged groups so external usage baseline is exact)
        const subtractedKeys = new Set();
        if (!item.isMergedGroup) {
            itemLabSubjects.forEach(labObj => {
                const savedId = labObj.subject?.saved_room_id;
                const k = `${item.id}_${labObj.subject?.id}_${savedId}`;
                if (savedId && usedLabRooms.has(String(savedId)) && !subtractedKeys.has(k)) {
                    subtractedKeys.add(k);
                    usedLabRooms.set(String(savedId), Math.max(0, (usedLabRooms.get(String(savedId)) || 0) - 1));
                }
            });
        } else {
            item.originalSections.forEach(sec => {
                const raw = labSubjects.filter(sub =>
                    sub.program_name === sec.program_name &&
                    sub.semester === sec.semester &&
                    (!sub.department_id || Number(sub.department_id) === Number(sec.department_id)) &&
                    (sub.section_id === null || sub.section_id === sec.id)
                );
                raw.forEach(sub => {
                    const k = `${item.merge_group_id}_${sub.id}_${sub.saved_room_id}`;
                    if (sub.saved_room_id && usedLabRooms.has(String(sub.saved_room_id)) && !subtractedKeys.has(k)) {
                        subtractedKeys.add(k);
                        usedLabRooms.set(String(sub.saved_room_id), Math.max(0, (usedLabRooms.get(String(sub.saved_room_id)) || 0) - 1));
                    }
                });
            });
        }

        perItemSubjects.set(item.id, itemLabSubjects);
    });

    // 2. Keep external DB load (after subtracting current items' old saves in step 1);
    // do NOT pre-freeze stale saved_room_id stacking so Best Match & Apply Suggestions balance evenly across all labs!
    // 3. Rank labs per subject across items (already ordered largest strength first) and increment planned usage on every item
    const resultMap = new Map();
    items.forEach(item => {
        const list = perItemSubjects.get(item.id) || [];
        const sectionUsed = perItemUsedSet.get(item.id);

        const labSubjectSuggs = list.map(labObj => {
            const sub = labObj.subject;
            // Tight 10% slack for normal classes (<= 60 students -> 0.90), max 15% slack for large classes (> 60 -> 0.85)
            const bufferRatio = labObj.strength > 60 ? 0.85 : 0.90;
            const adjLabStrength = labObj.strength * bufferRatio;
            const suggs = rankLabRoomsForSubject({
                subject: sub,
                item,
                allLabRooms: candidateLabRooms,
                departments,
                sectionUsedLabRooms: sectionUsed,
                usedLabRooms,
                adjLabStrength
            });

            const weeklyBlocks = getSubjectWeeklyLabBlocks(sub);
            if (suggs.length > 0 && suggs[0]) {
                const chosenId = String(suggs[0].id);
                usedLabRooms.set(chosenId, (usedLabRooms.get(chosenId) || 0) + weeklyBlocks);
                sectionUsed.add(chosenId);
            }

            return {
                subject: sub,
                suggestions: suggs,
                isFit: suggs.length > 0 && (Number(suggs[0].capacity) || 0) >= adjLabStrength,
                labStrength: labObj.strength,
                weeklyBlocks,
                isSharedInGroup: item.isMergedGroup && labObj.sectionsCount > 1,
                ownerSectionLabel: (labObj.ownerLabels && labObj.ownerLabels.length === 1) ? labObj.ownerLabels[0] : null,
                originalIds: labObj.originalIds
            };
        });

        resultMap.set(item.id, labSubjectSuggs);
    });

    return resultMap;
};

export const isTheoryRoom = (r) =>
    r && r.room_type !== 'lab' && r.room_type !== 'office' && Number(r.is_office) !== 1 && (r.is_active === undefined || Number(r.is_active) === 1);

export const getRoomDeptIds = (r) => {
    if (!r) return [];
    if (Array.isArray(r.department_ids) && r.department_ids.length > 0) {
        return [...new Set(r.department_ids.map(Number).filter(id => !isNaN(id) && id > 0))];
    }
    const single = Number(r.department_id);
    return (!isNaN(single) && single > 0) ? [single] : [];
};

export const isSharedRoom = (r) =>
    Boolean(r && getRoomDeptIds(r).length === 0);

export const isRoomAssignedToDept = (r, deptId) => {
    if (!r || !deptId || deptId === 'all') return false;
    const target = Number(deptId);
    return getRoomDeptIds(r).includes(target);
};

/**
 * Ownership tier for theory room prioritization:
 * 0 = Exclusive to the target department only
 * 1 = Multi-department room that includes the target department (e.g. AG + CSE)
 * 2 = Shared room (no specific department)
 * 3 = Other department room (last-resort fallback)
 */
export const getTheoryRoomTier = (r, deptId) => {
    const deptIds = getRoomDeptIds(r);
    if (deptIds.length === 0) return 2;
    if (!deptId || deptId === 'all') return deptIds.length === 1 ? 0 : 1;
    const target = Number(deptId);
    if (deptIds.includes(target)) {
        return deptIds.length === 1 ? 0 : 1;
    }
    return 3;
};

/**
 * Computes baseline room usage across other sessions/departments while avoiding
 * double-subtraction for merged sections sharing the same home_room_id.
 */
export const computeBaseTheoryRoomUsage = ({ rooms = [], sections = [] }) => {
    const usage = {};
    rooms.forEach(r => {
        usage[r.id] = Number(r.theory_allocation_count) || 0;
    });

    const seenUnits = new Set();
    sections.forEach(sec => {
        const unitKey = sec.merge_group_id ? `merge_${sec.merge_group_id}` : `sec_${sec.id}`;
        if (seenUnits.has(unitKey)) return;
        seenUnits.add(unitKey);

        if (sec.home_room_id && usage[sec.home_room_id] !== undefined) {
            usage[sec.home_room_id] = Math.max(0, usage[sec.home_room_id] - 1);
        }
    });
    return usage;
};

/**
 * Returns sorted theory room options for a class/section dropdown:
 * Exclusive Own Dept -> Multi-Dept (incl. Own Dept) -> Shared -> Other Dept (fallback)
 */
export const getSelectableTheoryRooms = ({
    rooms = [],
    fallbackTheoryRooms = [],
    item,
    selectedBuilding = 'all',
    selectedDepartment = 'all',
    selectedFloor = 'all',
    currentSelectedRoomId = null
}) => {
    const targetDept = (selectedDepartment && selectedDepartment !== 'all')
        ? selectedDepartment
        : item?.department_id;
    const effectiveBldgId = (selectedBuilding && selectedBuilding !== 'all')
        ? selectedBuilding
        : (item?.building_id || item?.class_building_id || item?.dept_building_id || null);

    const seenIds = new Set();
    const combined = [];
    [...rooms, ...fallbackTheoryRooms].forEach(r => {
        if (!r || seenIds.has(r.id) || !isTheoryRoom(r)) return;
        seenIds.add(r.id);

        if (selectedBuilding && selectedBuilding !== 'all' && String(r.building_id) !== String(selectedBuilding)) {
            return;
        }
        if (item?.building_id && String(r.building_id) !== String(item.building_id)) {
            return;
        }

        const isCurrentSelection = currentSelectedRoomId && currentSelectedRoomId !== 'none' && String(r.id) === String(currentSelectedRoomId);
        if (selectedFloor && selectedFloor !== 'all' && !isCurrentSelection && getFloorLabel(r) !== selectedFloor) {
            return;
        }

        const tier = getTheoryRoomTier(r, targetDept);
        if (tier === 2 || tier === 3) {
            if (effectiveBldgId && String(r.building_id) !== String(effectiveBldgId)) {
                return;
            }
        }
        combined.push({
            ...r,
            _tier: tier,
            _deptCount: getRoomDeptIds(r).length,
            _isSmart: Number(r.is_smart_room) === 1,
            _floorRank: getRoomFloorRank(r),
            _floorLabel: getFloorLabel(r)
        });
    });

    const isFirstYear = isFirstYearClass(item);
    const isAimlOrSecond = isAimlClass(item) || isSecondYearClass(item);

    combined.sort((a, b) => {
        if (a._tier !== b._tier) return a._tier - b._tier;
        if (a._tier === 1 && a._deptCount !== b._deptCount) return a._deptCount - b._deptCount;
        if (isFirstYear) {
            const lowA = a._floorRank <= 1 ? 0 : (a._floorRank === 2 ? 1 : 2);
            const lowB = b._floorRank <= 1 ? 0 : (b._floorRank === 2 ? 1 : 2);
            if (lowA !== lowB) return lowA - lowB;
            if (a._isSmart !== b._isSmart) return a._isSmart ? -1 : 1;
            if (a._floorRank !== b._floorRank) return a._floorRank - b._floorRank;
        } else if (isAimlOrSecond) {
            if (a._isSmart !== b._isSmart) return a._isSmart ? -1 : 1;
        }
        const deptA = a.department_name || '';
        const deptB = b.department_name || '';
        if (deptA !== deptB) return deptA.localeCompare(deptB);
        return (Number(a.capacity) || 0) - (Number(b.capacity) || 0);
    });

    return combined;
};

/**
 * Assigns optimal theory rooms across all offline classes (First Year -> AIML -> Second Year -> Senior, largest-first):
 * 1. First Year students get top priority for Smart Rooms and Ground/1st Floor (A/B) rooms (never Top floor D/H when A/B is free).
 * 2. AIML & Second Year students get prioritized for remaining Smart / Project Rooms.
 * 3. Exhaust ALL unused (used === 0) Exclusive Own-Dept rooms before touching Multi-Dept/Shared/reusing rooms.
 * 4. Senior students naturally take upper-floor (C/D/H) classrooms so Ground/1st floors stay open for First Year.
 */
export const buildBalancedTheorySuggestionsMap = ({
    items = [],
    rooms = [],
    fallbackTheoryRooms = [],
    baseRoomUsage = {},
    selectedBuilding = 'all'
}) => {
    const liveUsage = new Map();
    [...rooms, ...fallbackTheoryRooms].forEach(r => {
        if (r) liveUsage.set(r.id, Number(baseRoomUsage[r.id]) || 0);
    });

    const resultMap = new Map();

    const getPriorityBucket = (used, tier) => {
        if (tier === 0 && used === 0) return 0; // Unused exclusive own-dept classroom
        if (tier === 1 && used === 0) return 1; // Unused multi-dept classroom assigned to own dept
        if (tier === 2 && used === 0) return 2; // Unused shared classroom in same building
        if (tier === 0 && used === 1) return 3; // Reuse exclusive own-dept classroom (2nd class)
        if (tier === 1 && used === 1) return 4; // Reuse multi-dept classroom (2nd class)
        if (tier === 2 && used === 1) return 5; // Reuse shared classroom (2nd class)
        if (tier === 3 && used === 0) return 6; // Last resort: unused other-dept room in same building
        if (tier === 3 && used === 1) return 7; // Last resort: reuse other-dept room (2nd class)
        return 8;
    };

    const orderedItems = [...items].sort((a, b) => {
        const strA = a.student_strength || 0;
        const strB = b.student_strength || 0;
        const adjA = strA * (((parseInt(a.semester, 10) || 0) >= 6) ? 0.70 : 0.85);
        const adjB = strB * (((parseInt(b.semester, 10) || 0) >= 6) ? 0.70 : 0.85);
        // Reserve scarce large-hall capacity FIRST for jumbo classes (adj > 65), then 1st Year/AIML/2nd Year, largest-first
        const jumboA = adjA > 65 ? 0 : 1;
        const jumboB = adjB > 65 ? 0 : 1;
        if (jumboA !== jumboB) return jumboA - jumboB;
        if (jumboA === 0 && strA !== strB) return strB - strA;
        const pA = getClassAllocationPriorityRank(a);
        const pB = getClassAllocationPriorityRank(b);
        if (pA !== pB) return pA - pB;
        return strB - strA;
    });

    const maxAdjDemandInBatch = Math.max(0, ...items.map(it => {
        const s = it.student_strength || 0;
        const r = ((parseInt(it.semester, 10) || 0) >= 6) ? 0.70 : 0.85;
        return s * r;
    }));

    orderedItems.forEach(item => {
        if (item.mode === 'Online' || (item.student_strength || 0) === 0) {
            resultMap.set(item.id, null);
            return;
        }

        const strength = item.student_strength || 0;
        const semNum = parseInt(item.semester, 10);
        const bufferRatio = (!isNaN(semNum) && semNum >= 6) ? 0.70 : 0.85;
        const adjustedStrength = strength * bufferRatio;
        const isFirstYear = isFirstYearClass(item);
        const isSecondYear = isSecondYearClass(item);
        const isAiml = isAimlClass(item);
        const wantsSmartRoom = isFirstYear || isAiml || isSecondYear;

        const candidates = getSelectableTheoryRooms({
            rooms,
            fallbackTheoryRooms,
            item,
            selectedBuilding,
            selectedDepartment: item.department_id
        });

        if (candidates.length === 0) {
            resultMap.set(item.id, null);
            return;
        }

        const scored = candidates.map(r => {
            const cap = Number(r.capacity) || 0;
            const used = liveUsage.get(r.id) || 0;
            const tier = getTheoryRoomTier(r, item.department_id);
            const bucket = getPriorityBucket(used, tier);
            const hasCapacity = cap > 0 ? 1 : 0;
            const capFit = cap >= adjustedStrength ? 1 : 0;
            // Prevent extreme mismatch (e.g. 110 students placed in a 38-seat hall just because it has used=0)
            const capacityRatio = adjustedStrength > 0 ? (cap / adjustedStrength) : 1;
            const severelyUndersized = (capFit === 0 && capacityRatio < 0.72) ? 1 : 0;
            // Protect scarce high-capacity halls (e.g. H1=86, A12=72) from small batches (<= 55) when larger demand exists
            const hasSmallerFitAlt = cap >= 70 && adjustedStrength <= 55 && maxAdjDemandInBatch > 65;
            const avoidJumboWaste = hasSmallerFitAlt ? 1 : 0;
            // Also avoid wasting 55-65 rooms on tiny <= 35 batches when 24-45 rooms exist cleanly
            const hasTinyAltAvailable = strength <= 35 && cap >= 55 && candidates.some(cr => {
                const cCap = Number(cr.capacity) || 0;
                return cCap >= adjustedStrength && cCap <= 48 && (liveUsage.get(cr.id) || 0) <= 1;
            });
            const avoidMediumWaste = hasTinyAltAvailable ? 1 : 0;
            // Soft balance penalty: keep used<=1 preferred, used<=2 usable before forced undersized mismatch
            const usabilityTier = used === 0 ? 0 : (used === 1 ? 1 : (used === 2 ? 2 : 3));

            const floorRank = getRoomFloorRank(r);
            const isSmart = isProjectOrSmartRoom(r) ? 1 : 0;
            // First Year strongly avoids upper/top floors (D/H) when Ground/1st (A/B) exists
            const firstYearFloorTier = isFirstYear ? (floorRank <= 1 ? 0 : (floorRank === 2 ? 1 : 2)) : 0;
            // Senior years leave lower/smart rooms for 1st/2nd Year & AIML when regular upper-floor rooms fit cleanly
            const smartMatchOrder = wantsSmartRoom ? (isSmart ? 0 : 1) : (isSmart ? 1 : 0);
            const seniorFloorOrder = (!isFirstYear && !isSecondYear && !isAiml) ? (floorRank >= 2 ? 0 : 1) : 0;
            return {
                room: r,
                cap,
                used,
                tier,
                deptCount: getRoomDeptIds(r).length,
                bucket,
                hasCapacity,
                capFit,
                severelyUndersized,
                avoidJumboWaste,
                avoidMediumWaste,
                usabilityTier,
                floorRank,
                firstYearFloorTier,
                smartMatchOrder,
                seniorFloorOrder
            };
        });

        scored.sort((a, b) => {
            if (a.hasCapacity !== b.hasCapacity) return b.hasCapacity - a.hasCapacity;
            // Never suggest a tiny 38-seat room to a 110+ class while a usable large/mid hall (used <= 2) exists in the dept
            const aHardUndersized = (a.severelyUndersized && a.usabilityTier <= 2) ? 1 : 0;
            const bHardUndersized = (b.severelyUndersized && b.usabilityTier <= 2) ? 1 : 0;
            if (a.severelyUndersized !== b.severelyUndersized && (a.usabilityTier <= 2 && b.usabilityTier <= 2)) {
                return a.severelyUndersized - b.severelyUndersized;
            }
            if (aHardUndersized !== bHardUndersized && a.usabilityTier <= 2 && b.usabilityTier <= 2) {
                return aHardUndersized - bHardUndersized;
            }
            // Prefer usable rooms that actually fit capacity (used <= 1) over undersized rooms with used === 0
            const aFitUsable = (a.capFit && a.usabilityTier <= 1) ? 0 : 1;
            const bFitUsable = (b.capFit && b.usabilityTier <= 1) ? 0 : 1;
            if (aFitUsable !== bFitUsable) return aFitUsable - bFitUsable;
            if (a.avoidJumboWaste !== b.avoidJumboWaste) return a.avoidJumboWaste - b.avoidJumboWaste;
            if (a.avoidMediumWaste !== b.avoidMediumWaste) return a.avoidMediumWaste - b.avoidMediumWaste;
            if (a.bucket !== b.bucket) return a.bucket - b.bucket;
            if (a.bucket === 8) {
                if (a.used !== b.used) return a.used - b.used;
                if (a.tier !== b.tier) return a.tier - b.tier;
            }
            if (a.capFit !== b.capFit) return b.capFit - a.capFit;
            // When class exceeds comfortable room capacity (!capFit), largest capacity ALWAYS beats floor/senior preferences
            if (!a.capFit && !b.capFit && a.cap !== b.cap) return b.cap - a.cap;
            // First Year floor safety & Smart Room match within the same ownership/capacity tier
            if (a.firstYearFloorTier !== b.firstYearFloorTier) return a.firstYearFloorTier - b.firstYearFloorTier;
            if (a.smartMatchOrder !== b.smartMatchOrder) return a.smartMatchOrder - b.smartMatchOrder;
            if (isFirstYear && a.floorRank !== b.floorRank) return a.floorRank - b.floorRank;
            if (a.seniorFloorOrder !== b.seniorFloorOrder) return a.seniorFloorOrder - b.seniorFloorOrder;
            if (a.deptCount !== b.deptCount) return a.deptCount - b.deptCount;
            return a.capFit ? (a.cap - b.cap) : (b.cap - a.cap);
        });

        const chosen = scored[0];
        liveUsage.set(chosen.room.id, (liveUsage.get(chosen.room.id) || 0) + 1);
        resultMap.set(item.id, {
            room: chosen.room,
            exactFit: chosen.capFit === 1
        });
    });

    return resultMap;
};

export const filterExternalDbConflicts = (roomObj, sections = [], uiConflicts = []) => {
    const dbConflicts = roomObj?.theory_allocated_classes
        ? String(roomObj.theory_allocated_classes).split(', ').map(s => s.trim()).filter(Boolean)
        : [];
    if (dbConflicts.length === 0) return [];

    const loadedLabels = new Set();
    sections.forEach(s => {
        const full = `${s.semester} ${s.program_name}${s.section_name ? ` ${s.section_name}` : ''}`.trim().toLowerCase();
        const base = `${s.semester} ${s.program_name}`.trim().toLowerCase();
        if (full) loadedLabels.add(full);
        if (base) loadedLabels.add(base);
    });

    return dbConflicts.filter(dbStr => {
        const norm = dbStr.trim().toLowerCase();
        if (loadedLabels.has(norm)) return false;
        const cleanDbStr = dbStr.replace(/ [A-Z0-9]+$/, '');
        return !uiConflicts.some(uiStr => dbStr.includes(uiStr) || uiStr.includes(cleanDbStr));
    });
};

/**
 * Sorts rooms cleanly by Building (A Block -> B Block -> ...) and then
 * naturally by floor / room number (A* -> B* -> C* -> D* -> E* -> H* ...).
 */
export const sortRoomsByBuildingAndFloor = (roomsList = []) => {
    const getFloorBucket = (num) => {
        const s = String(num || '').trim().toUpperCase();
        const firstChar = s.charAt(0);
        if (firstChar >= 'A' && firstChar <= 'Z') {
            return { group: 0, prefix: firstChar };
        }
        return { group: 1, prefix: '' };
    };

    return [...roomsList].sort((a, b) => {
        const bldgA = String(a?.building_name || '').trim();
        const bldgB = String(b?.building_name || '').trim();
        if (bldgA !== bldgB) {
            if (!bldgA) return 1;
            if (!bldgB) return -1;
            const cmpB = bldgA.localeCompare(bldgB, undefined, { numeric: true, sensitivity: 'base' });
            if (cmpB !== 0) return cmpB;
        }

        const numA = String(a?.room_number || '').trim();
        const numB = String(b?.room_number || '').trim();
        const fA = getFloorBucket(numA);
        const fB = getFloorBucket(numB);
        if (fA.group !== fB.group) return fA.group - fB.group;
        if (fA.prefix !== fB.prefix) return fA.prefix.localeCompare(fB.prefix);
        return numA.localeCompare(numB, undefined, { numeric: true, sensitivity: 'base' });
    });
};

export const getFilteredTheoryRoomPools = ({
    rooms = [],
    allSharedRooms = [],
    selectedBuilding = 'all',
    selectedDepartment = 'all',
    selectedFloor = 'all',
    baseRoomUsage = {},
    currentRoomAllocations = {}
}) => {
    const matchesBuilding = (r) =>
        !selectedBuilding || selectedBuilding === 'all' || String(r.building_id) === String(selectedBuilding);
    const matchesFloor = (r) =>
        !selectedFloor || selectedFloor === 'all' || getFloorLabel(r) === selectedFloor;

    const theoryInBuilding = rooms.filter(r => isTheoryRoom(r) && matchesBuilding(r) && matchesFloor(r));

    const deptFilteredRooms = (selectedDepartment && selectedDepartment !== 'all')
        ? theoryInBuilding.filter(r => isRoomAssignedToDept(r, selectedDepartment))
        : theoryInBuilding;

    const usedRooms = deptFilteredRooms.filter(r =>
        ((baseRoomUsage[r.id] || 0) + (currentRoomAllocations[r.id] || 0)) > 0
    );

    const usedSet = new Set(usedRooms.map(r => String(r.id)));
    const availableRooms = deptFilteredRooms.filter(r => !usedSet.has(String(r.id)));

    const sharedSource = Array.isArray(allSharedRooms) && allSharedRooms.length > 0
        ? allSharedRooms
        : theoryInBuilding.filter(r => isSharedRoom(r) || getRoomDeptIds(r).length > 1);
    const sharedRooms = sharedSource.filter(r => {
        if (!matchesBuilding(r) || !matchesFloor(r)) return false;
        const dIds = getRoomDeptIds(r);
        if (dIds.length === 0) return true; // General shared (no specific dept) always shown
        // Multi-department shared room (2+ depts):
        // Show in All Departments, or when filtering by one of its specifically assigned departments
        if (!selectedDepartment || selectedDepartment === 'all') return true;
        return dIds.includes(Number(selectedDepartment));
    });

    return {
        totalRooms: sortRoomsByBuildingAndFloor(deptFilteredRooms),
        usedRooms: sortRoomsByBuildingAndFloor(usedRooms),
        availableRooms: sortRoomsByBuildingAndFloor(availableRooms),
        sharedRooms: sortRoomsByBuildingAndFloor(sharedRooms)
    };
};
