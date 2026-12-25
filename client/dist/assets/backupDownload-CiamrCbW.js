import{i as e}from"./rolldown-runtime-aKtaBQYM.js";import{a as t,o as n}from"./index-Cs3WqiDB.js";import{t as r}from"./sweetalert2.all-52egNBBD.js";var i=e(r(),1);function a(e){let t=Number(e||0);return t<=0?`0 B`:t<1024?`${t} B`:t<1024*1024?`${(t/1024).toFixed(1)} KB`:`${(t/(1024*1024)).toFixed(2)} MB`}function o(e){if(!e)return`—`;let t=new Date(e);return Number.isNaN(t.getTime())?`—`:t.toLocaleString(`en-IN`,{day:`2-digit`,month:`short`,year:`numeric`,hour:`2-digit`,minute:`2-digit`,hour12:!0})}async function s(e){if(!e?.relative_path)return!1;if(e.security?.isSuspicious)return await i.default.fire({icon:`error`,title:`Download Blocked (Security Threat)`,html:`
                <div class="text-start small">
                    <p class="mb-2">This file was flagged as potentially malicious and cannot be downloaded:</p>
                    <ul class="text-danger ps-3 mb-0">
                        ${(e.security.warnings||[`Suspicious content detected`]).map(e=>`<li>${e}</li>`).join(``)}
                    </ul>
                </div>
            `,confirmButtonColor:`#dc2626`}),!1;let r=e.original_name||e.stored_name||`backup.xlsx`,s=e.uploaded_by_username?`${e.uploaded_by_username} (${e.department_code||`ADMIN`})`:e.department_code||`Server Archive`;if(!(await i.default.fire({title:`Confirm Backup File Download?`,icon:`question`,html:`
            <div class="text-start small">
                <div class="mb-1"><strong>File:</strong> <span class="text-primary">${r}</span></div>
                <div class="mb-1"><strong>Module:</strong> ${e.category_label||e.category||`—`}</div>
                <div class="mb-1"><strong>Format / Size:</strong> ${e.ext||`FILE`} &bull; ${a(e.file_size)}</div>
                <div class="mb-1"><strong>Uploaded By:</strong> ${s}</div>
                <div class="mb-2"><strong>Uploaded On:</strong> ${o(e.created_at)}</div>
                <div class="p-2 rounded bg-success-subtle text-success-emphasis border border-success-subtle">
                    <i class="bi bi-shield-check me-1"></i> Security scan passed — safe spreadsheet file.
                </div>
            </div>
        `,showCancelButton:!0,confirmButtonColor:`#4f46e5`,cancelButtonColor:`#6c757d`,confirmButtonText:`Yes, Download File`,cancelButtonText:`Cancel`})).isConfirmed)return!1;try{let i=await t.get(`/uploaded-files/download`,{params:{path:e.relative_path},responseType:`blob`}),a=window.URL.createObjectURL(new Blob([i.data])),o=document.createElement(`a`);return o.href=a,o.setAttribute(`download`,r),document.body.appendChild(o),o.click(),o.remove(),window.URL.revokeObjectURL(a),n.success(`Downloaded ${r}`),!0}catch(e){let t=`Failed to download backup file`;if(e.response?.data instanceof Blob)try{let n=await e.response.data.text(),r=JSON.parse(n);r?.message&&(t=r.message)}catch{}else e.response?.data?.message&&(t=e.response.data.message);return n.error(t),!1}}export{o as n,a as r,s as t};