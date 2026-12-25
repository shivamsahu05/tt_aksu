import fs from 'fs';
import path from 'path';

export const ALLOWED_SPREADSHEET_EXTS = new Set(['.csv', '.xlsx', '.xls']);
export const ALLOWED_IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp']);

// High-risk executable, server-script, web-shell, and active-content extensions
export const DANGEROUS_EXT_REGEX = /\.(php\d*|phtml|phar|exe|dll|msi|msp|bat|cmd|sh|bash|zsh|ps1|vbs|vbe|js|mjs|cjs|jsx|ts|html|htm|xhtml|svg|asp|aspx|jsp|jspx|cgi|pl|py|rb|jar|war|ear|com|scr|pif|hta|reg)(?=\.|$)/i;

/**
 * Checks a filename for dangerous extensions, null bytes, or double-extension tricks (e.g. shell.php.csv).
 */
export function scanFilenameForThreats(filename) {
    const warnings = [];
    const name = String(filename || '');
    if (!name) return { isSuspicious: false, warnings };

    if (name.includes('\0')) {
        warnings.push('Null-byte injection character detected in filename');
    }

    const segments = name.split('.');
    if (segments.length > 2) {
        // Check intermediate segments e.g. exploit.php.csv or payload.exe.xlsx
        for (let i = 1; i < segments.length - 1; i++) {
            const seg = `.${segments[i]}`;
            if (DANGEROUS_EXT_REGEX.test(seg)) {
                warnings.push(`Double-extension disguise detected (.${segments[i]} before ${path.extname(name)})`);
            }
        }
    }

    const ext = path.extname(name).toLowerCase();
    if (ext && DANGEROUS_EXT_REGEX.test(ext)) {
        warnings.push(`Dangerous executable/script extension (${ext})`);
    }

    return {
        isSuspicious: warnings.length > 0,
        warnings,
    };
}

/**
 * Inspects file header magic bytes and opening payload for executables, web shells, or HTML/JS injection.
 */
export function inspectFileContentForThreats(filePath) {
    const warnings = [];
    if (!filePath || !fs.existsSync(filePath)) return { isSuspicious: false, warnings };

    const ext = path.extname(filePath).toLowerCase();
    const fnCheck = scanFilenameForThreats(path.basename(filePath));
    warnings.push(...fnCheck.warnings);

    try {
        const fd = fs.openSync(filePath, 'r');
        const buf = Buffer.alloc(4096);
        const bytesRead = fs.readSync(fd, buf, 0, 4096, 0);
        fs.closeSync(fd);

        if (bytesRead <= 0) {
            return { isSuspicious: warnings.length > 0, warnings };
        }

        const slice = buf.subarray(0, bytesRead);

        // Windows PE (.exe / .dll) magic bytes: MZ (0x4D 0x5A)
        if (bytesRead >= 2 && slice[0] === 0x4d && slice[1] === 0x5a) {
            warnings.push('Windows executable binary signature (MZ header) detected');
        }
        // Linux ELF executable: 0x7F 'ELF'
        if (bytesRead >= 4 && slice[0] === 0x7f && slice[1] === 0x45 && slice[2] === 0x4c && slice[3] === 0x46) {
            warnings.push('Linux ELF executable binary signature detected');
        }
        // Mach-O or Java class binary
        if (bytesRead >= 4 && slice[0] === 0xca && slice[1] === 0xfe && slice[2] === 0xba && slice[3] === 0xbe) {
            warnings.push('Compiled binary / Java class header detected');
        }

        // For .xlsx (OOXML ZIP), verify PK header; for .xls (OLE2), verify D0 CF 11 E0
        const isZipMagic = bytesRead >= 2 && slice[0] === 0x50 && slice[1] === 0x4b;
        const isOleMagic = bytesRead >= 4 && slice[0] === 0xd0 && slice[1] === 0xcf && slice[2] === 0x11 && slice[3] === 0xe0;

        // Text-signature checks (for CSV, rogue files, or misnamed files pretending to be .xlsx/.xls)
        const headText = slice.toString('utf8');
        if (/<\?(php|=)/i.test(headText)) {
            warnings.push('PHP code tag (<?php) detected inside file');
        }
        if (/<script\b|<iframe\b|<object\b|<embed\b/i.test(headText)) {
            warnings.push('Embedded HTML/JavaScript tag (<script>/<iframe>) detected');
        }
        if (/^#!/m.test(headText) && !isZipMagic && !isOleMagic) {
            warnings.push('Shell script shebang (#!) detected');
        }
        if (ext === '.xlsx' && !isZipMagic && !isOleMagic) {
            // Some CSV/HTML exports save as .xls, so only flag plain scripts/executables or invalid non-ZIP .xlsx with suspicious text
            if (/<html\b|<!doctype\s+html/i.test(headText)) {
                warnings.push('HTML document disguised with .xlsx extension');
            }
        }
        if (ext === '.csv') {
            // Detect CSV formula / DDE command execution payloads like =cmd|, +cmd|, =HYPERLINK(...cmd
            const lines = headText.split(/\r?\n/).slice(0, 40);
            for (const line of lines) {
                const cells = line.split(',');
                for (const cell of cells) {
                    const trimmed = cell.replace(/^["'\s]+/, '');
                    if (/^[=+\-@]\s*(cmd|powershell|wscript|cscript|mshta|regsvr32)\b/i.test(trimmed) || /^=.*\b(shell|exec|system)\s*\(/i.test(trimmed)) {
                        warnings.push('Dangerous CSV Formula / Command Injection payload detected');
                        break;
                    }
                }
                if (warnings.some(w => w.includes('Formula'))) break;
            }
        }
    } catch {
        // Ignore read race errors
    }

    const uniqueWarnings = Array.from(new Set(warnings));
    return {
        isSuspicious: uniqueWarnings.length > 0,
        warnings: uniqueWarnings,
    };
}

/**
 * Scans an entire uploads directory tree for ANY unauthorized/rogue files (e.g. .php, .exe, .sh, .js, HTML, or disguised files).
 */
export function scanUploadsTreeForThreats(uploadsRootDir) {
    const threats = [];
    if (!uploadsRootDir || !fs.existsSync(uploadsRootDir)) return threats;

    const rootReal = fs.realpathSync(uploadsRootDir);

    const walk = (dir, relDir) => {
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        for (const entry of entries) {
            if (entry.name === '.gitkeep') continue;
            const fullPath = path.join(dir, entry.name);
            let realPath;
            try {
                realPath = fs.realpathSync(fullPath);
            } catch {
                continue;
            }
            if (!realPath.startsWith(rootReal + path.sep)) continue;

            const relPath = (relDir ? `${relDir}/${entry.name}` : entry.name).replace(/\\/g, '/');
            if (entry.isDirectory()) {
                walk(fullPath, relPath);
                continue;
            }
            if (!entry.isFile()) continue;

            const ext = path.extname(entry.name).toLowerCase();
            const isTeachersPhotoDir = relPath.startsWith('teachers/');
            const allowedInFolder = isTeachersPhotoDir ? ALLOWED_IMAGE_EXTS.has(ext) : ALLOWED_SPREADSHEET_EXTS.has(ext);
            const stat = fs.statSync(fullPath);

            const contentScan = inspectFileContentForThreats(fullPath);
            const reasons = [...contentScan.warnings];

            if (!allowedInFolder) {
                reasons.unshift(`Unauthorized file type (${ext || 'no extension'}) found in uploads/${relDir || 'root'}`);
            }

            if (reasons.length > 0) {
                threats.push({
                    relative_path: relPath,
                    file_name: entry.name,
                    folder: relDir || 'root',
                    ext: ext ? ext.replace('.', '').toUpperCase() : 'UNKNOWN',
                    file_size: stat.size,
                    detected_at: stat.mtime.toISOString(),
                    reasons: Array.from(new Set(reasons)),
                    severity: DANGEROUS_EXT_REGEX.test(ext) || reasons.some(r => r.includes('PHP') || r.includes('executable') || r.includes('Double-extension'))
                        ? 'critical'
                        : 'warning',
                });
            }
        }
    };

    walk(uploadsRootDir, '');
    return threats;
}
