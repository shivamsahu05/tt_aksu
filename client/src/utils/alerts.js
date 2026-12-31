import Swal from 'sweetalert2';

export const safeDelete = async (itemName, deleteCallback) => {
    // Step 1: Initial Warning
    const step1 = await Swal.fire({
        title: `Delete ${itemName}?`,
        text: "Are you sure you want to delete this record?",
        icon: 'warning',
        showCancelButton: true,
        confirmButtonColor: '#d33',
        cancelButtonColor: '#6c757d',
        confirmButtonText: 'Continue',
        cancelButtonText: 'Cancel'
    });

    if (step1.isConfirmed) {
        // Step 2: Final Confirmation
        const step2 = await Swal.fire({
            title: 'Final Confirmation',
            text: "This action is permanent and cannot be undone. Do you really want to continue?",
            icon: 'error',
            showCancelButton: true,
            confirmButtonColor: '#dc3545',
            cancelButtonColor: '#6c757d',
            confirmButtonText: 'Yes, Delete Permanently',
            cancelButtonText: 'Cancel',
            focusCancel: true
        });

        if (step2.isConfirmed) {
            await deleteCallback();
        }
    }
};

export const showSuccess = (message) => {
    Swal.fire({
        icon: 'success',
        title: 'Success!',
        text: message,
        timer: 2000,
        showConfirmButton: false
    });
};

/**
 * Two-step confirmation for high-risk bulk clear/delete actions:
 * Step 1 shows a warning prompt; Step 2 requires typing `confirmPhrase` (e.g. "CLEAR").
 */
export const confirmDoubleTypedAction = async ({
    title,
    text,
    confirmPhrase = 'CLEAR',
    step1ConfirmText = 'Yes, continue!',
    step2Title = 'Verify Action',
    step2Detail = ''
}) => {
    const step1 = await Swal.fire({
        title,
        text,
        icon: 'warning',
        showCancelButton: true,
        confirmButtonColor: '#d33',
        cancelButtonColor: '#3085d6',
        confirmButtonText: step1ConfirmText,
        cancelButtonText: 'Cancel'
    });

    if (!step1.isConfirmed) return false;

    const normalizedPhrase = String(confirmPhrase).trim().toUpperCase();
    const safePhraseHtml = normalizedPhrase.replace(/[<>&"']/g, '');

    const step2 = await Swal.fire({
        title: step2Title,
        html: `
            <div style="text-align:left; font-size:0.92rem;">
                ${step2Detail ? `<p class="mb-2">${step2Detail}</p>` : ''}
                <p class="mb-2 text-danger fw-semibold">
                    This action will permanently remove the selected assignments.
                </p>
                <p class="mb-0">
                    Please type <code style="background:#fee2e2; color:#991b1b; padding:2px 8px; border-radius:6px; font-weight:700;">${safePhraseHtml}</code> below to confirm:
                </p>
            </div>
        `,
        icon: 'error',
        input: 'text',
        inputPlaceholder: `Type ${normalizedPhrase} to confirm`,
        inputAttributes: {
            autocomplete: 'off',
            autocapitalize: 'characters',
            spellcheck: 'false'
        },
        showCancelButton: true,
        confirmButtonColor: '#dc3545',
        cancelButtonColor: '#6c757d',
        confirmButtonText: 'Confirm & Clear',
        cancelButtonText: 'Cancel',
        focusCancel: true,
        inputValidator: (value) => {
            if (String(value || '').trim().toUpperCase() !== normalizedPhrase) {
                return `Please type "${normalizedPhrase}" to confirm!`;
            }
            return null;
        }
    });

    return Boolean(step2.isConfirmed);
};
