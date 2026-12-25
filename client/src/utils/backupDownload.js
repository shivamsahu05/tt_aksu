import api from './api';
import { toast } from 'react-toastify';
import Swal from 'sweetalert2';

export function formatFileSize(bytes) {
    const n = Number(bytes || 0);
    if (n <= 0) return '0 B';
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatBackupDateTime(dt) {
    if (!dt) return '—';
    const d = new Date(dt);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleString('en-IN', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
    });
}

export async function downloadUploadedBackupFile(file) {
    if (!file?.relative_path) return false;

    if (file.security?.isSuspicious) {
        await Swal.fire({
            icon: 'error',
            title: 'Download Blocked (Security Threat)',
            html: `
                <div class="text-start small">
                    <p class="mb-2">This file was flagged as potentially malicious and cannot be downloaded:</p>
                    <ul class="text-danger ps-3 mb-0">
                        ${(file.security.warnings || ['Suspicious content detected']).map(w => `<li>${w}</li>`).join('')}
                    </ul>
                </div>
            `,
            confirmButtonColor: '#dc2626',
        });
        return false;
    }

    const displayName = file.original_name || file.stored_name || 'backup.xlsx';
    const uploaderText = file.uploaded_by_username
        ? `${file.uploaded_by_username} (${file.department_code || 'ADMIN'})`
        : (file.department_code || 'Server Archive');

    const confirm = await Swal.fire({
        title: 'Confirm Backup File Download?',
        icon: 'question',
        html: `
            <div class="text-start small">
                <div class="mb-1"><strong>File:</strong> <span class="text-primary">${displayName}</span></div>
                <div class="mb-1"><strong>Module:</strong> ${file.category_label || file.category || '—'}</div>
                <div class="mb-1"><strong>Format / Size:</strong> ${file.ext || 'FILE'} &bull; ${formatFileSize(file.file_size)}</div>
                <div class="mb-1"><strong>Uploaded By:</strong> ${uploaderText}</div>
                <div class="mb-2"><strong>Uploaded On:</strong> ${formatBackupDateTime(file.created_at)}</div>
                <div class="p-2 rounded bg-success-subtle text-success-emphasis border border-success-subtle">
                    <i class="bi bi-shield-check me-1"></i> Security scan passed — safe spreadsheet file.
                </div>
            </div>
        `,
        showCancelButton: true,
        confirmButtonColor: '#4f46e5',
        cancelButtonColor: '#6c757d',
        confirmButtonText: 'Yes, Download File',
        cancelButtonText: 'Cancel',
    });

    if (!confirm.isConfirmed) return false;

    try {
        const res = await api.get('/uploaded-files/download', {
            params: { path: file.relative_path },
            responseType: 'blob',
        });
        const url = window.URL.createObjectURL(new Blob([res.data]));
        const link = document.createElement('a');
        link.href = url;
        link.setAttribute('download', displayName);
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.URL.revokeObjectURL(url);
        toast.success(`Downloaded ${displayName}`);
        return true;
    } catch (err) {
        let errMsg = 'Failed to download backup file';
        if (err.response?.data instanceof Blob) {
            try {
                const text = await err.response.data.text();
                const parsed = JSON.parse(text);
                if (parsed?.message) errMsg = parsed.message;
            } catch {
                // keep default
            }
        } else if (err.response?.data?.message) {
            errMsg = err.response.data.message;
        }
        toast.error(errMsg);
        return false;
    }
}
