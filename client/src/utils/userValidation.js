/**
 * Shared contact & OTP readiness validation for User Management.
 */

export function isValidEmail(email) {
    if (!email || typeof email !== 'string') return false;
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

export function isValidMobile(mobile) {
    if (!mobile) return false;
    const digits = String(mobile).replace(/\D/g, '');
    return digits.length >= 10;
}

export function getMissingContactFields(user) {
    const missing = [];
    if (!isValidEmail(user?.email)) {
        missing.push('Email ID');
    }
    if (!isValidMobile(user?.mobile)) {
        missing.push('Mobile Number (10 digits)');
    }
    return missing;
}

export function parsePermissionsList(raw) {
    if (!raw) return [];
    if (Array.isArray(raw)) return raw.filter(Boolean);
    if (typeof raw === 'string') {
        try {
            const parsed = JSON.parse(raw);
            return Array.isArray(parsed) ? parsed.filter(Boolean) : [];
        } catch {
            return [];
        }
    }
    return [];
}
