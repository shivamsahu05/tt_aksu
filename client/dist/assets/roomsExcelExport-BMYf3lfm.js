import{i as e}from"./rolldown-runtime-aKtaBQYM.js";import{a as t}from"./index-BOAIYOi9.js";import{t as n}from"./sweetalert2.all-52egNBBD.js";import{n as r,t as i}from"./exportToExcel-kmEI6Qjf.js";var a=e(n(),1),o=[{value:`Ground Floor`,short:`GF`,label:`GF - Ground Floor`},{value:`First Floor`,short:`FF`,label:`FF - First Floor`},{value:`Second Floor`,short:`SF`,label:`SF - Second Floor`},{value:`Third Floor`,short:`TF`,label:`TF - Third Floor`},{value:`Fourth Floor`,short:`4F`,label:`4F - Fourth Floor`},{value:`Fifth Floor`,short:`5F`,label:`5F - Fifth Floor`},{value:`Sixth Floor`,short:`6F`,label:`6F - Sixth Floor`},{value:`Basement`,short:`BF`,label:`BF - Basement`}],s=[{value:`A`,label:`GF - Ground Floor (A)`},{value:`B`,label:`FF - First Floor (B)`},{value:`C`,label:`SF - Second Floor (C)`},{value:`D`,label:`TF - Third Floor (D)`},{value:`E_PLUS`,label:`4F+ - Fourth Floor & Above`},{value:`OTHER`,label:`BF / Other (Basement / Fld)`}],c=e=>{let t=String(e||``).trim();if(!t)return``;let n=t.toLowerCase(),r=o.find(e=>e.value.toLowerCase()===n||e.short.toLowerCase()===n||e.label.toLowerCase()===n);return r?r.short:/ground/.test(n)?`GF`:/first|1st/.test(n)?`FF`:/second|2nd/.test(n)?`SF`:/third|3rd/.test(n)?`TF`:/fourth|4th/.test(n)?`4F`:/fifth|5th/.test(n)?`5F`:/sixth|6th/.test(n)?`6F`:/basement|lgf/.test(n)?`BF`:t},l=e=>String(e??``).replace(/&/g,`&amp;`).replace(/</g,`&lt;`).replace(/>/g,`&gt;`).replace(/"/g,`&quot;`).replace(/'/g,`&#39;`),u={A:1,B:2,C:3,D:4,E:5,F:6,G:7,H:8,I:9,J:10,K:11,L:12},d=e=>{let t=String(e||``).trim().toUpperCase();if(!t)return 99;let n=t[0];return u[n]?u[n]:/^\d/.test(t)?20:50},f=e=>[...e].sort((e,t)=>{let n=String(e.building||`Main Block`).trim(),r=String(t.building||`Main Block`).trim(),i=n.localeCompare(r,void 0,{numeric:!0,sensitivity:`base`});if(i!==0)return i;let a=d(e.room_number)-d(t.room_number);return a===0?String(e.room_number||``).localeCompare(String(t.room_number||``),void 0,{numeric:!0,sensitivity:`base`}):a}),p=e=>{let t=Number(e.is_lab)===1||e.is_lab===!0||e.room_type===`lab`,n=Number(e.is_office)===1||e.is_office===!0||e.room_type===`office`,r=t&&n?`Office + Laboratory`:t?`Laboratory`:n?`Office`:`Classroom`;return{room_number:e.room_number||``,building:e.building||`Main Block`,floor:e.floor||``,capacity:Number(e.capacity)>0?Number(e.capacity):``,type:r,department_code:e.department_code||`Shared`,lab_type:t&&e.lab_type||``,department_name:e.department_name||`Shared / Common`,smart_room:Number(e.is_smart_room)===1||e.is_smart_room===!0?`Yes`:`No`,incharges:e.incharges&&e.incharges.length>0?e.incharges.map(e=>e.label).join(`, `):``,status:Number(e.is_active)===1||e.is_active===!0?`Active`:`Inactive`}},m=[{header:`Sr`,key:(e,t)=>t+1,align:`center`,type:`number`},{header:`Room Number`,key:`room_number`},{header:`Building`,key:`building`},{header:`Floor`,key:`floor`},{header:`Capacity`,key:`capacity`,align:`center`,type:`number`},{header:`Type`,key:`type`},{header:`Department Code`,key:`department_code`,align:`center`},{header:`Lab Type (Optional)`,key:`lab_type`},{header:`Department Name`,key:`department_name`},{header:`Smart Room`,key:`smart_room`,align:`center`},{header:`Lab Incharge / Faculty (Optional)`,key:`incharges`},{header:`Status`,key:`status`,align:`center`}],h=async({buildings:e=[],departments:n=[],buildingFilter:o=``,deptFilter:s=``,floorFilter:c=``,typeFilter:u=``,statusFilter:d=``,searchTerm:h=``,isDeptAdmin:g=!1})=>{let _=g?[`<option value="" ${s===``?`selected`:``}>My Dept Rooms</option>`,`<option value="all_accessible" ${s===`all_accessible`?`selected`:``}>My Dept + Shared</option>`,`<option value="shared" ${s===`shared`?`selected`:``}>Shared Only</option>`].join(``):[`<option value="" ${s===``?`selected`:``}>All Departments</option>`,`<option value="shared" ${s===`shared`?`selected`:``}>Shared / General Only</option>`,...n.map(e=>{let t=String(e.id)===String(s)?`selected`:``;return`<option value="${l(e.id)}" ${t}>${l(e.short_code?`${e.short_code} - ${e.name}`:e.name)}</option>`})].join(``),v=`
        <div class="text-start" style="font-size:13px;">
            <div class="row g-2 mb-2">
                <div class="col-6">
                    <label class="form-label fw-semibold mb-1">Building / Block Scope</label>
                    <select id="swal-room-building" class="form-select form-select-sm">
                        <option value="" ${o?``:`selected`}>All Blocks (Complete)</option>
                        ${e.map(e=>`<option value="${l(e.name)}" ${e.name===o?`selected`:``}>${l(e.name)}</option>`).join(``)}
                    </select>
                </div>
                <div class="col-6">
                    <label class="form-label fw-semibold mb-1">Floor</label>
                    <select id="swal-room-floor" class="form-select form-select-sm">
                        <option value="" ${c?``:`selected`}>All Floors</option>
                        <option value="A" ${c===`A`?`selected`:``}>Ground Floor (A)</option>
                        <option value="B" ${c===`B`?`selected`:``}>First Floor (B)</option>
                        <option value="C" ${c===`C`?`selected`:``}>Second Floor (C)</option>
                        <option value="D" ${c===`D`?`selected`:``}>Third Floor (D)</option>
                        <option value="E_PLUS" ${c===`E_PLUS`?`selected`:``}>Fourth Floor &amp; Above (E+, 6)</option>
                        <option value="OTHER" ${c===`OTHER`?`selected`:``}>Other</option>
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
                        <option value="" ${u?``:`selected`}>All Types</option>
                        <option value="theory" ${u===`theory`?`selected`:``}>Classroom</option>
                        <option value="lab" ${u===`lab`?`selected`:``}>Laboratory</option>
                        <option value="office" ${u===`office`?`selected`:``}>Office Only</option>
                        <option value="office_lab" ${u===`office_lab`?`selected`:``}>Office + Laboratory</option>
                    </select>
                </div>
                <div class="col-6">
                    <label class="form-label fw-semibold mb-1">Status</label>
                    <select id="swal-room-status" class="form-select form-select-sm">
                        <option value="" ${d?``:`selected`}>All Status</option>
                        <option value="active" ${d===`active`?`selected`:``}>Active Only</option>
                        <option value="inactive" ${d===`inactive`?`selected`:``}>Inactive Only</option>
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
                    ${h?`Apply current search filter ("${l(h)}")`:`Exports all matching rooms (upload-ready headings)`}
                </label>
            </div>
        </div>
    `,y=await a.default.fire({title:`Export Rooms (Block-Wise)`,html:v,icon:`question`,showCancelButton:!0,confirmButtonColor:`#198754`,cancelButtonColor:`#6b7280`,confirmButtonText:`<i class="bi bi-file-earmark-excel me-1"></i> Download Excel`,cancelButtonText:`Cancel`,width:540,preConfirm:()=>({building:document.getElementById(`swal-room-building`)?.value||``,floor:document.getElementById(`swal-room-floor`)?.value||``,department:document.getElementById(`swal-room-dept`)?.value||``,type:document.getElementById(`swal-room-type`)?.value||``,status:document.getElementById(`swal-room-status`)?.value||``,layout:document.getElementById(`swal-room-layout`)?.value||`single_sorted`,useSearch:!!document.getElementById(`swal-room-search`)?.checked})});if(!y.isConfirmed||!y.value)return;let b=y.value,x=new URLSearchParams;x.set(`page`,`1`),x.set(`limit`,`5000`),b.useSearch&&h&&x.set(`search`,h),b.building&&x.set(`building`,b.building),b.floor&&x.set(`floor`,b.floor),b.department&&x.set(`department`,b.department),b.type&&x.set(`type`,b.type),b.status&&x.set(`status`,b.status),a.default.fire({title:`Preparing Rooms Excel...`,text:`Sorting rooms block-wise...`,allowOutsideClick:!1,didOpen:()=>a.default.showLoading()});try{let e=await t.get(`/rooms?${x.toString()}`);a.default.close();let o=e.data?.data||[];if(o.length===0){a.default.fire(`No Rooms Found`,`No rooms match the selected block/filter criteria.`,`info`);return}let s=f(o).map(p),c=b.building?b.building.replace(/\s+/g,`_`):`All_Blocks`,l=n.find(e=>String(e.id)===String(b.department)),u=`Rooms_${c}_${l?(l.short_code||l.name).replace(/\s+/g,`_`):b.department?b.department:`All_Depts`}`;if(b.layout===`per_block_sheets`&&!b.building){let e=new Map;s.forEach(t=>{let n=t.building||`Main Block`;e.has(n)||e.set(n,[]),e.get(n).push(t)}),await i({filename:u,sheets:Array.from(e.entries()).map(([e,t])=>({sheetName:e,columns:m,data:t})),excludeTitleAndNotes:!0,plainBody:!0});return}await r({filename:u,sheetName:b.building||`Rooms_Block_Wise`,columns:m,data:s,excludeTitleAndNotes:!0,plainBody:!0,skipPreview:!0})}catch(e){a.default.close(),console.error(`Rooms Excel export failed:`,e),a.default.fire(`Export Error`,`Failed to export rooms to Excel.`,`error`)}};export{h as i,o as n,c as r,s as t};