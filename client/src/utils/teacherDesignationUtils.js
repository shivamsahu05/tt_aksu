const DESIGNATION_SHORT_CODES = {
    'ASSISTANT PROFESSOR': 'AP',
    'ASSOCIATE PROFESSOR': 'Assoc. Prof',
    'PROFESSOR': 'Prof',
    'TEACHING ASSOCIATE': 'TA',
    'LAB ASSISTANT': 'LA',
    'LAB INSTRUCTOR': 'LI',
    'LAB TECHNICIAN': 'LT',
    'LAB DEMONSTRATOR': 'LD',
    'GUEST LECTURER': 'GL',
    'ADJUNCT LECTURER': 'AL',
    'LECTURER - PART TIME': 'PT Lec',
    'LECTURER': 'Lec',
    'HARDWARE NETWORK ENGINEER': 'HNE',
    'IBM TRAINER': 'IBM',
    'WORKSHOP INCHARGE': 'WI',
    'RESEARCH OFFICER': 'RO',
    'SENIOR FACULTY': 'SF',
    'ADMINISTRATOR': 'Admin',
    'DIRECTOR AND HEAD': 'Director & Head',
    'DIRECTOR': 'Director',
    'DEAN': 'Dean',
    'WELDER': 'Welder'
};

export const getDesignationShortCode = (designation) => {
    if (!designation) return '';
    const upper = String(designation).trim().toUpperCase();
    if (DESIGNATION_SHORT_CODES[upper]) return DESIGNATION_SHORT_CODES[upper];
    const initials = upper
        .split(/[\s\-/]+/)
        .filter(w => w && !['OF', 'AND', 'IN', 'THE'].includes(w))
        .map(w => w[0])
        .join('');
    return initials || upper;
};

export const isLabStaffDesignation = (designation) => {
    if (!designation) return false;
    return /lab|workshop|technician|demonstrator|hardware|welder/i.test(String(designation));
};

export const getDesignationBadgeStyle = (designation) => {
    if (isLabStaffDesignation(designation)) {
        return {
            backgroundColor: '#f3e8ff',
            color: '#6b21a8',
            border: '1px solid #d8b4fe'
        };
    }
    const upper = String(designation || '').toUpperCase();
    if (/PROFESSOR|DIRECTOR|DEAN|HEAD/.test(upper) && !upper.includes('ASSISTANT')) {
        return {
            backgroundColor: '#fef3c7',
            color: '#92400e',
            border: '1px solid #fcd34d'
        };
    }
    return {
        backgroundColor: '#e0f2fe',
        color: '#0369a1',
        border: '1px solid #bae6fd'
    };
};
