/**
 * Backend Subject-to-Lab Domain Compatibility Helper.
 * Mirrors client labSuggestionUtils rules so fallback scheduling never assigns
 * Computer classes to Music/Pharmacy/FTIR/Biotech labs, while still allowing
 * genuinely cross-building labs (e.g., Chemistry Lab in B Block) when needed.
 */

const BOUNDARY_TOKENS = new Set([
    'ai', 'ml', 'os', 'ee', 'me', 'ce', 'ct', 'ag', 'it', 'cs',
    'cse', 'bca', 'mca', 'bac', 'bbb', 'eee', 'ece', 'bee', 'cad', 'cam', 'mpw',
    'adm', 'oop', 'ids', 'iot', 'evs', 'bmt', 'bmlt', 'dmlt', 'pms', 'che', 'phy',
    'des', 'aef', 'mne', 'ssd', 'vlsi', 'dbms', 'pmds', 'ds-c', 'erpw', 'osncb',
    'vapt', 'ftir', 'aids', 'aiml', 'csae', 'bcail', 'ctt', '.net', 'php', 'sql',
    'pl/sql', 'c++', 'mine', 'soil', 'crop', 'seed', 'chem', 'bio', 'art', 'pa', 'md'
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
            'information technology', 'erpw', 'project', 'icsl', 'adsl', 'sel', 'mpl'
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
            'floriculture', 'pomology', 'olericulture', 'agst', 'agron', 'horti', 'ftir'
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
        deptKeywords: ['music', 'md']
    },
    {
        id: 'fine_art_performing',
        subjectKeywords: ['fine art', 'painting', 'sculpture', 'sketching', 'drawing', 'dance', 'drama', 'theatre', 'performing art'],
        roomKeywords: ['fine art', 'performing art', 'dance', 'drama', 'theatre', 'studio'],
        deptKeywords: ['performing arts', 'department of art', 'art', 'pa']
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
    const lower = String(text).toLowerCase();
    return keywords.some(kw => {
        if (kw.length <= 3 || BOUNDARY_TOKENS.has(kw) || /[^a-z0-9\s]/.test(kw)) {
            const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, 'i').test(lower);
        }
        return lower.includes(kw);
    });
};

export const getAllocSubjectDomains = (alloc, sectionDeptText = '') => {
    const subText = `${alloc?.subject_name || ''} ${alloc?.subject_code || ''}`;
    const explicit = SUBJECT_DOMAIN_RULES.filter(rule => matchesAnyKeyword(subText, rule.subjectKeywords));
    if (explicit.length > 0) return explicit;
    if (sectionDeptText) {
        return SUBJECT_DOMAIN_RULES.filter(rule => matchesAnyKeyword(sectionDeptText, rule.deptKeywords));
    }
    return [];
};

export const evaluateLabRoomCompatibility = (room, alloc, sectionDeptText = '', roomDeptText = '') => {
    const subjectDomains = getAllocSubjectDomains(alloc, sectionDeptText);
    const subjectDomainIds = new Set(subjectDomains.map(d => d.id));

    const roomLabelText = `${room?.room_number || ''} ${room?.lab_type || ''}`;
    const explicitRoomDomains = SUBJECT_DOMAIN_RULES.filter(rule => matchesAnyKeyword(roomLabelText, rule.roomKeywords));
    const deptRoomDomains = SUBJECT_DOMAIN_RULES.filter(rule => matchesAnyKeyword(roomDeptText, rule.deptKeywords));

    const exactLabMatch = subjectDomains.length > 0 && explicitRoomDomains.some(d => subjectDomainIds.has(d.id));
    const deptDomainMatch = subjectDomains.length > 0 && explicitRoomDomains.length === 0 && deptRoomDomains.some(d => subjectDomainIds.has(d.id));
    const isDomainMatch = exactLabMatch || deptDomainMatch;

    const rDepts = Array.isArray(room?.department_ids) && room.department_ids.length > 0
        ? room.department_ids
        : (room?.department_id ? [room.department_id] : []);
    const isShared = rDepts.length === 0;

    const hasExplicitMismatch = subjectDomains.length > 0 && explicitRoomDomains.length > 0 && !exactLabMatch;
    const hasDeptMismatch = subjectDomains.length > 0 && explicitRoomDomains.length === 0 && deptRoomDomains.length > 0 && !deptDomainMatch && !isShared;
    const isIncompatible = hasExplicitMismatch || hasDeptMismatch;

    return { isCompatible: !isIncompatible, isDomainMatch, exactLabMatch };
};
