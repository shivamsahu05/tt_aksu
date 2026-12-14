/**
 * Subject-aware Lab Room suggestion & prioritization utilities for Smart Room Allocator.
 * Supports same-department labs across buildings, shared labs across buildings,
 * and cross-department subject-relevant labs (e.g., Chemistry -> Bio/Biotech, Electrical -> EE, Workshop -> ME).
 */

const SUBJECT_DOMAIN_RULES = [
    {
        id: 'computer',
        subjectKeywords: [
            'computer', 'csae', 'cse', 'bca', 'mca', 'bcail', 'ai', 'artificial intelligence',
            'machine learning', 'deep learning', 'data science', 'data structure', 'dbms',
            'database', 'python', 'java', 'c++', 'programming', 'coding', 'web', 'software',
            'operating system', 'os lab', 'linux', 'network', 'cloud', 'cyber', 'algorithm', 'iot'
        ],
        targetKeywords: ['comput', 'csae', 'cse', 'it', 'software', 'bca', 'mca', 'ai', 'cyber']
    },
    {
        id: 'chemistry_bio',
        subjectKeywords: [
            'chem', 'chemistry', 'bio', 'biotech', 'biotechnology', 'microbio', 'biochem',
            'genetics', 'molecular', 'botany', 'zoology', 'life science', 'pharma', 'evs',
            'environmental', 'organic', 'inorganic', 'analytical'
        ],
        targetKeywords: ['chem', 'bio', 'biotech', 'life science', 'basic science', 'applied science', 'pharma', 'agst', 'agri']
    },
    {
        id: 'electrical',
        subjectKeywords: [
            'electr', 'eee', 'ece', 'circuit', 'digital', 'analog', 'microprocessor',
            'microcontroller', 'power system', 'electrical machine', 'control system',
            'signal', 'instrumentation', 'vlsi', 'embedded', 'bee', 'basic electrical'
        ],
        targetKeywords: ['electr', 'eee', 'ece', 'ee']
    },
    {
        id: 'mechanical_workshop',
        subjectKeywords: [
            'mech', 'workshop', 'manufactur', 'mpw', 'thermo', 'fluid', 'cad', 'cam',
            'lathe', 'welding', 'carpentry', 'fitting', 'foundry', 'machine drawing',
            'engineering graphics', 'engg graphics', 'automobile', 'ic engine', 'heat transfer'
        ],
        targetKeywords: ['mech', 'workshop', 'manufactur', 'auto', 'me']
    },
    {
        id: 'civil_cement',
        subjectKeywords: [
            'civil', 'concrete', 'survey', 'soil', 'geotech', 'struct', 'hydraul',
            'transport', 'cement', 'material testing', 'bmt', 'building material'
        ],
        targetKeywords: ['civil', 'cement', 'ct', 'struct', 'ce']
    },
    {
        id: 'physics',
        subjectKeywords: ['physics', 'optics', 'laser', 'applied physics', 'engineering physics'],
        targetKeywords: ['physic', 'basic science', 'applied science', 'biotech']
    },
    {
        id: 'agriculture',
        subjectKeywords: ['agri', 'agron', 'horti', 'crop', 'plant', 'entomol', 'pathol', 'seed', 'dairy', 'soil science'],
        targetKeywords: ['agri', 'agst', 'horti']
    },
    {
        id: 'pharmacy',
        subjectKeywords: ['pharm', 'pharmacology', 'pharmaceutics', 'anatomy', 'dispensing', 'pharmacognosy'],
        targetKeywords: ['pharm']
    },
    {
        id: 'management_language',
        subjectKeywords: ['communication', 'english', 'language', 'soft skill', 'presentation', 'accounting', 'tally', 'commerce'],
        targetKeywords: ['manage', 'comm', 'english', 'language', 'mba', 'bba', 'bcom']
    }
];

const matchesAnyKeyword = (text, keywords) => {
    if (!text || !keywords?.length) return false;
    const lower = text.toLowerCase();
    return keywords.some(kw => {
        if (kw.length <= 3) {
            // Short codes like "ai", "ee", "ct", "me", "os" should match as tokens/boundaries
            const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, 'i').test(lower);
        }
        return lower.includes(kw);
    });
};

const getMatchedDomainsForSubject = (subject) => {
    const subText = `${subject?.full_name || ''} ${subject?.short_code || ''}`;
    return SUBJECT_DOMAIN_RULES.filter(rule => matchesAnyKeyword(subText, rule.subjectKeywords));
};

export const rankLabRoomsForSubject = ({
    subject,
    item,
    allLabRooms = [],
    departments = [],
    sectionUsedLabRooms = new Set(),
    adjLabStrength = 0
}) => {
    const labOnlyRooms = allLabRooms.filter(r => r.room_type === 'lab');
    if (labOnlyRooms.length === 0) return [];

    const effectiveClassBuildingId = item?.building_id || item?.class_building_id || item?.dept_building_id || null;
    const classDept = departments.find(d => Number(d.id) === Number(item?.department_id));
    const classDeptText = `${classDept?.name || ''} ${classDept?.short_code || ''} ${item?.dept_short_code || ''}`;

    const matchedDomains = getMatchedDomainsForSubject(subject);
    const domainTargetKeywords = matchedDomains.flatMap(d => d.targetKeywords);

    const ownDeptMatchesDomain = matchedDomains.length === 0
        ? true
        : matchesAnyKeyword(classDeptText, domainTargetKeywords);

    const scored = labOnlyRooms.map(r => {
        const deptIds = Array.isArray(r.department_ids) && r.department_ids.length > 0
            ? r.department_ids.map(Number)
            : (r.department_id ? [Number(r.department_id)] : []);
        const isShared = deptIds.length === 0;
        const isOwnDept = item?.department_id ? deptIds.includes(Number(item.department_id)) : false;
        const isSubjectDept = subject?.department_id ? deptIds.includes(Number(subject.department_id)) : false;

        const roomDeptText = `${r.department_name || ''} ${r.department_short_code || ''}`;
        const roomLabelText = `${r.room_number || ''} ${r.lab_type || ''}`;

        const roomSpecificSubjectMatch = matchedDomains.length > 0 && matchesAnyKeyword(roomLabelText, domainTargetKeywords);
        const deptDomainMatch = matchedDomains.length > 0 && matchesAnyKeyword(roomDeptText, domainTargetKeywords);
        const isSharedLabSubjectMatch = isShared && roomSpecificSubjectMatch;
        const isCrossDeptDomainMatch = !isShared && !isOwnDept && (isSubjectDept || roomSpecificSubjectMatch || deptDomainMatch);

        // Eligible if: own department (any building), shared lab (any building), or subject-relevant cross-department lab
        const isEligible = isOwnDept || isShared || isCrossDeptDomainMatch;

        // Priority tier (lower = higher priority):
        // - If subject matches own department (or has no special external domain):
        //     0: Own dept lab matching subject keywords explicitly (or Shared lab explicitly tagged for this subject)
        //     1: Own dept lab (same building prioritized inside tier)
        //     2: Shared lab (any building, same building prioritized inside tier)
        //     3: Subject-relevant cross-department lab
        // - If subject belongs to another domain (e.g. Chemistry in CSE, Electrical in CSE, MPW Workshop in CSE):
        //     0: Own dept lab explicitly tagged for that subject OR subject's assigned dept lab OR Shared lab explicitly tagged for that subject
        //     1: Cross-department lab matching subject's domain (e.g. Bio/Biotech for Chemistry, EE for Electrical, ME for Workshop)
        //     2: General Shared lab (any building — same building first) OR Own dept general lab
        let tier = 4;
        if (ownDeptMatchesDomain) {
            if (isOwnDept && roomSpecificSubjectMatch) tier = 0;
            else if (isOwnDept) tier = 1;
            else if (isSharedLabSubjectMatch) tier = 1;
            else if (isShared) tier = 2;
            else if (isCrossDeptDomainMatch) tier = 3;
        } else {
            if ((isOwnDept && roomSpecificSubjectMatch) || isSubjectDept || isSharedLabSubjectMatch) tier = 0;
            else if (isCrossDeptDomainMatch) tier = 1;
            else if (isShared || isOwnDept) tier = 2;
        }

        const capFit = (r.capacity || 0) >= adjLabStrength;
        const sameBuilding = Boolean(effectiveClassBuildingId && Number(r.building_id) === Number(effectiveClassBuildingId));
        const unusedInSection = !sectionUsedLabRooms.has(r.id);

        return {
            room: {
                ...r,
                _isSubjectMatch: Boolean(isCrossDeptDomainMatch || isSharedLabSubjectMatch || (isOwnDept && roomSpecificSubjectMatch) || isSubjectDept),
                _isCrossDept: Boolean(!isShared && !isOwnDept)
            },
            isEligible,
            tier,
            capFit,
            sameBuilding,
            unusedInSection,
            isOwnDept,
            usageCount: r.lab_allocation_count || 0,
            capacity: r.capacity || 0
        };
    });

    const eligibleList = scored.filter(entry => entry.isEligible);
    // Fallback to all campus labs only if zero eligible rooms were found
    const candidates = eligibleList.length > 0 ? eligibleList : scored;

    candidates.sort((a, b) => {
        if (a.tier !== b.tier) return a.tier - b.tier;
        if (a.capFit !== b.capFit) return a.capFit ? -1 : 1;
        if (a.sameBuilding !== b.sameBuilding) return a.sameBuilding ? -1 : 1;
        if (a.isOwnDept !== b.isOwnDept) return a.isOwnDept ? -1 : 1;
        if (a.unusedInSection !== b.unusedInSection) return a.unusedInSection ? -1 : 1;
        if (a.usageCount !== b.usageCount) return a.usageCount - b.usageCount;
        return a.capFit ? (a.capacity - b.capacity) : (b.capacity - a.capacity);
    });

    const sortedRooms = candidates.map(c => c.room);
    if (sortedRooms.length > 0 && sortedRooms[0]) {
        sectionUsedLabRooms.add(sortedRooms[0].id);
    }
    return sortedRooms;
};
