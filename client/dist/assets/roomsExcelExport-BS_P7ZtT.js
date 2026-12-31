import{i as e}from"./rolldown-runtime-aKtaBQYM.js";import{a as t}from"./index-dmhNIvyy.js";import{t as n}from"./sweetalert2.all-52egNBBD.js";import{n as r,t as i}from"./exportToExcel-BpOlSIfP.js";var a=e(n(),1),o=e=>String(e??``).replace(/&/g,`&amp;`).replace(/</g,`&lt;`).replace(/>/g,`&gt;`).replace(/"/g,`&quot;`).replace(/'/g,`&#39;`),s={A:1,B:2,C:3,D:4,E:5,F:6,G:7,H:8,I:9,J:10,K:11,L:12},c=e=>{let t=String(e||``).trim().toUpperCase();if(!t)return 99;let n=t[0];return s[n]?s[n]:/^\d/.test(t)?20:50},l=e=>[...e].sort((e,t)=>{let n=String(e.building||`Main Block`).trim(),r=String(t.building||`Main Block`).trim(),i=n.localeCompare(r,void 0,{numeric:!0,sensitivity:`base`});if(i!==0)return i;let a=c(e.room_number)-c(t.room_number);return a===0?String(e.room_number||``).localeCompare(String(t.room_number||``),void 0,{numeric:!0,sensitivity:`base`}):a}),u=e=>{let t=Number(e.is_lab)===1||e.is_lab===!0||e.room_type===`lab`,n=Number(e.is_office)===1||e.is_office===!0||e.room_type===`office`,r=t&&n?`Office + Laboratory`:t?`Laboratory`:n?`Office`:`Classroom`;return{room_number:e.room_number||``,building:e.building||`Main Block`,capacity:Number(e.capacity)>0?Number(e.capacity):``,type:r,department_code:e.department_code||`Shared`,lab_type:t&&e.lab_type||``,department_name:e.department_name||`Shared / Common`,smart_room:Number(e.is_smart_room)===1||e.is_smart_room===!0?`Yes`:`No`,incharges:e.incharges&&e.incharges.length>0?e.incharges.map(e=>e.label).join(`, `):``,status:Number(e.is_active)===1||e.is_active===!0?`Active`:`Inactive`}},d=[{header:`Sr`,key:(e,t)=>t+1,align:`center`,type:`number`},{header:`Room Number`,key:`room_number`},{header:`Building`,key:`building`},{header:`Capacity`,key:`capacity`,align:`center`,type:`number`},{header:`Type`,key:`type`},{header:`Department Code`,key:`department_code`,align:`center`},{header:`Lab Type (Optional)`,key:`lab_type`},{header:`Department Name`,key:`department_name`},{header:`Smart Room`,key:`smart_room`,align:`center`},{header:`Lab Incharge / Faculty (Optional)`,key:`incharges`},{header:`Status`,key:`status`,align:`center`}],f=async({buildings:e=[],departments:n=[],buildingFilter:s=``,deptFilter:c=``,floorFilter:f=``,typeFilter:p=``,statusFilter:m=``,searchTerm:h=``,isDeptAdmin:g=!1})=>{let _=g?[`<option value="" ${c===``?`selected`:``}>My Dept Rooms</option>`,`<option value="all_accessible" ${c===`all_accessible`?`selected`:``}>My Dept + Shared</option>`,`<option value="shared" ${c===`shared`?`selected`:``}>Shared Only</option>`].join(``):[`<option value="" ${c===``?`selected`:``}>All Departments</option>`,`<option value="shared" ${c===`shared`?`selected`:``}>Shared / General Only</option>`,...n.map(e=>{let t=String(e.id)===String(c)?`selected`:``;return`<option value="${o(e.id)}" ${t}>${o(e.short_code?`${e.short_code} - ${e.name}`:e.name)}</option>`})].join(``),v=`
        <div class="text-start" style="font-size:13px;">
            <div class="row g-2 mb-2">
                <div class="col-6">
                    <label class="form-label fw-semibold mb-1">Building / Block Scope</label>
                    <select id="swal-room-building" class="form-select form-select-sm">
                        <option value="" ${s?``:`selected`}>All Blocks (Complete)</option>
                        ${e.map(e=>`<option value="${o(e.name)}" ${e.name===s?`selected`:``}>${o(e.name)}</option>`).join(``)}
                    </select>
                </div>
                <div class="col-6">
                    <label class="form-label fw-semibold mb-1">Floor</label>
                    <select id="swal-room-floor" class="form-select form-select-sm">
                        <option value="" ${f?``:`selected`}>All Floors</option>
                        <option value="A" ${f===`A`?`selected`:``}>Ground Floor (A)</option>
                        <option value="B" ${f===`B`?`selected`:``}>First Floor (B)</option>
                        <option value="C" ${f===`C`?`selected`:``}>Second Floor (C)</option>
                        <option value="D" ${f===`D`?`selected`:``}>Third Floor (D)</option>
                        <option value="E_PLUS" ${f===`E_PLUS`?`selected`:``}>Fourth Floor &amp; Above (E+, 6)</option>
                        <option value="OTHER" ${f===`OTHER`?`selected`:``}>Other</option>
                    </select>
                </div>
            </div>
            <div class="mb-2">
                <label class="form-label fw-semibold mb-1">Department Scope</label>
                <select id="swal-room-dept" class="form-select form-select-sm">
                    ${_}
                </select>
            </div>
            <div class="row g-2 mb-2">
                <div class="col-6">
                    <label class="form-label fw-semibold mb-1">Room Type</label>
                    <select id="swal-room-type" class="form-select form-select-sm">
                        <option value="" ${p?``:`selected`}>All Types</option>
                        <option value="theory" ${p===`theory`?`selected`:``}>Classroom</option>
                        <option value="lab" ${p===`lab`?`selected`:``}>Laboratory</option>
                        <option value="office" ${p===`office`?`selected`:``}>Office Only</option>
                        <option value="office_lab" ${p===`office_lab`?`selected`:``}>Office + Laboratory</option>
                    </select>
                </div>
                <div class="col-6">
                    <label class="form-label fw-semibold mb-1">Status</label>
                    <select id="swal-room-status" class="form-select form-select-sm">
                        <option value="" ${m?``:`selected`}>All Status</option>
                        <option value="active" ${m===`active`?`selected`:``}>Active Only</option>
                        <option value="inactive" ${m===`inactive`?`selected`:``}>Inactive Only</option>
                    </select>
                </div>
            </div>
            <div class="mb-2">
                <label class="form-label fw-semibold mb-1">Block-Wise Sheet Format</label>
                <select id="swal-room-layout" class="form-select form-select-sm">
                    <option value="single_sorted" selected>Single Sheet &mdash; Block-Wise Sorted (A Block &rarr; B Block &rarr; ...)</option>
                    <option value="per_block_sheets">Separate Sheet / Tab per Block (One Tab per Building)</option>
                </select>
            </div>
            <div class="form-check mt-2">
                <input class="form-check-input" type="checkbox" id="swal-room-search" ${h?`checked`:``} ${h?``:`disabled`}>
                <label class="form-check-label small text-muted" for="swal-room-search">
                    ${h?`Apply current search filter ("${o(h)}")`:`Exports all matching rooms (upload-ready headings)`}
                </label>
            </div>
        </div>
    `,y=await a.default.fire({title:`Export Rooms (Block-Wise)`,html:v,icon:`question`,showCancelButton:!0,confirmButtonColor:`#198754`,cancelButtonColor:`#6b7280`,confirmButtonText:`<i class="bi bi-file-earmark-excel me-1"></i> Download Excel`,cancelButtonText:`Cancel`,width:540,preConfirm:()=>({building:document.getElementById(`swal-room-building`)?.value||``,floor:document.getElementById(`swal-room-floor`)?.value||``,department:document.getElementById(`swal-room-dept`)?.value||``,type:document.getElementById(`swal-room-type`)?.value||``,status:document.getElementById(`swal-room-status`)?.value||``,layout:document.getElementById(`swal-room-layout`)?.value||`single_sorted`,useSearch:!!document.getElementById(`swal-room-search`)?.checked})});if(!y.isConfirmed||!y.value)return;let b=y.value,x=new URLSearchParams;x.set(`page`,`1`),x.set(`limit`,`5000`),b.useSearch&&h&&x.set(`search`,h),b.building&&x.set(`building`,b.building),b.floor&&x.set(`floor`,b.floor),b.department&&x.set(`department`,b.department),b.type&&x.set(`type`,b.type),b.status&&x.set(`status`,b.status),a.default.fire({title:`Preparing Rooms Excel...`,text:`Sorting rooms block-wise...`,allowOutsideClick:!1,didOpen:()=>a.default.showLoading()});try{let e=await t.get(`/rooms?${x.toString()}`);a.default.close();let o=e.data?.data||[];if(o.length===0){a.default.fire(`No Rooms Found`,`No rooms match the selected block/filter criteria.`,`info`);return}let s=l(o).map(u),c=b.building?b.building.replace(/\s+/g,`_`):`All_Blocks`,f=n.find(e=>String(e.id)===String(b.department)),p=`Rooms_${c}_${f?(f.short_code||f.name).replace(/\s+/g,`_`):b.department?b.department:`All_Depts`}`;if(b.layout===`per_block_sheets`&&!b.building){let e=new Map;s.forEach(t=>{let n=t.building||`Main Block`;e.has(n)||e.set(n,[]),e.get(n).push(t)}),await i({filename:p,sheets:Array.from(e.entries()).map(([e,t])=>({sheetName:e,columns:d,data:t})),excludeTitleAndNotes:!0,plainBody:!0});return}await r({filename:p,sheetName:b.building||`Rooms_Block_Wise`,columns:d,data:s,excludeTitleAndNotes:!0,plainBody:!0,skipPreview:!0})}catch(e){a.default.close(),console.error(`Rooms Excel export failed:`,e),a.default.fire(`Export Error`,`Failed to export rooms to Excel.`,`error`)}};export{f as t};