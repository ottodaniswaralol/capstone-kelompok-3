'use strict';
/* admin.js: Admin: verifikasi merchant dan alamat, pengguna, transaksi (FR-14) */
function openAddressReview(id){M={type:'address',merchantId:id};renderModal()}
function openMapsForMerchant(id){const m=merch(id);window.open('https://www.google.com/maps/search/?api=1&query='+encodeURIComponent(m.submittedAddress||m.address),'_blank','noopener,noreferrer')}
function verifyMerchantAddress(id,ok){
  const m=merch(id);if(!m)return;
  const coord=(val('verifiedCoord')||'').trim();
  if(ok&&coord&&!/^\s*-?\d{1,2}(\.\d+)?\s*,\s*-?\d{1,3}(\.\d+)?\s*$/.test(coord))return toast('Format koordinat: -6.226300, 106.853000 (salin dari Google Maps)');
  if(API.on)return apiGuard(async()=>{await apiFetch('/admin/merchants/'+rid(id)+'/address',{method:'PATCH',body:Object.assign({result:ok?'verified':'needs_revision',verifiedAddress:val('verifiedAddr')},ok&&coord?{coordinates:coord}:{})});M=null;await apiSyncAndRender(ok?'Alamat '+m.name+' terverifikasi':'Alamat ditandai perlu perbaikan')});
  if(ok){const corrected=(val('verifiedAddr')||m.submittedAddress||m.address).trim();m.verifiedAddress=corrected;m.address=corrected;m.addressStatus='verified';m.mapChecked=true;notify(m.userId,'Alamat usaha telah dikonfirmasi admin. Pendaftaran dapat dilanjutkan ke persetujuan akun.','admin');logEv('Admin memvalidasi alamat '+m.name);toast('Alamat '+m.name+' terverifikasi')}
  else{m.addressStatus='needs_revision';m.mapChecked=true;notify(m.userId,'Alamat usaha belum dapat diverifikasi. Silakan perbaiki alamat pada Profil Usaha.','admin');logEv('Admin meminta perbaikan alamat '+m.name);toast('Alamat ditandai perlu perbaikan')}
  M=null;save();render();
}
function approveMerchant(id){const m=merch(id);if(m.addressStatus!=='verified')return toast('Validasi alamat merchant melalui Google Maps terlebih dahulu.');if(API.on)return apiGuard(()=>apiFetch('/admin/merchants/'+rid(id)+'/status',{method:'PATCH',body:{status:'active'}}).then(()=>apiSyncAndRender(m.name+' disetujui')));m.status='active';notify(m.userId,'Akun merchant disetujui. Anda sudah dapat membuat listing pada jam yang diizinkan.','admin');logEv('Admin menyetujui merchant '+m.name);save();render();toast(m.name+' disetujui')}
function rejectMerchant(id){const m=merch(id);if(API.on)return apiGuard(()=>apiFetch('/admin/merchants/'+rid(id)+'/status',{method:'PATCH',body:{status:'rejected'}}).then(()=>apiSyncAndRender(m.name+' ditolak')));m.status='rejected';notify(m.userId,'Pendaftaran merchant ditolak.','admin');logEv('Admin menolak merchant '+m.name);save();render();toast(m.name+' ditolak')}
function reactivateMerchant(id){const m=merch(id);if(API.on)return apiGuard(()=>apiFetch('/admin/merchants/'+rid(id)+'/status',{method:'PATCH',body:{status:'active'}}).then(()=>apiSyncAndRender(m.name+' diaktifkan')));m.status='active';logEv('Admin mengaktifkan kembali '+m.name);save();render()}
function toggleUser(id){if(API.on)return apiToggleUser(id);const u=user(id);u.active=!u.active;logEv('Admin '+(u.active?'mengaktifkan':'menonaktifkan')+' akun '+u.name);save();render()}
const aItems=[['a:dashboard','Dashboard','🏠'],['a:users','Pengguna','👥'],['a:merchants','Merchant','🏪'],['a:transactions','Transaksi','🧾']];
function aShell(body){return shell(aItems,'Admin',body,'Administrator<br>ngeWARteg')}
/* ringkasan booking fee: dari server (mode API) atau dihitung dari data lokal (mode demo) */
const FEE_POLICY='Booking fee pembeli yang tidak mengambil pesanan (voucher kedaluwarsa atau berakhir pukul 00.00) hangus dan menjadi pendapatan platform. Pada pickup yang berhasil, booking fee adalah bagian harga makanan dan diteruskan ke merchant.';
function feeSummary(){
  if(API.on&&S.finance)return S.finance;
  const sum=st=>{const x=S.res.filter(r=>r.status===st);return {count:x.length,amount:x.reduce((a,r)=>a+(r.fee||0),0)}};
  const by={};S.res.filter(r=>r.status==='completed').forEach(r=>{const k=r.merchantId;by[k]=by[k]||{merchantName:merch(k).name,count:0,amount:0};by[k].count++;by[k].amount+=r.fee||0});
  return {platformRevenue:sum('expired'),toMerchant:sum('completed'),held:sum('active'),toMerchantByMerchant:Object.values(by).sort((a,b)=>b.amount-a.amount),policy:FEE_POLICY};
}
function feeCard(){
  const f=feeSummary(),box=(t,x,sub)=>'<div class="card"><span class="muted">'+t+'</span><div class="kpi">'+rp(x.amount)+'</div><span class="muted">'+x.count+' '+sub+'</span></div>';
  return '<h2 style="margin-bottom:10px">Booking fee</h2><div class="grid g3 admin-kpi-grid" style="margin-bottom:10px">'
    +box('Pendapatan platform (fee hangus)',f.platformRevenue,'voucher tidak diambil')
    +box('Diteruskan ke merchant',f.toMerchant,'pickup selesai')
    +box('Masih ditahan',f.held,'voucher aktif')+'</div>'
    +(f.toMerchantByMerchant.length?'<div class="card" style="margin-bottom:10px"><b>Titipan booking fee untuk merchant</b>'+f.toMerchantByMerchant.map(m=>'<div class="sumrow"><span>'+esc(m.merchantName)+' · '+m.count+' transaksi</span><b>'+rp(m.amount)+'</b></div>').join('')+'</div>':'')
    +'<p class="muted" style="margin:0 0 16px">ℹ️ '+esc(f.policy)+'</p>';
}
function vADash(){
  const consumers=S.users.filter(u=>u.role==='consumer').length,act=S.merchants.filter(m=>m.status==='active').length,rev=S.merchants.filter(m=>m.status==='review');
  return aShell('<div class="page-head"><div><h1>Dashboard Admin</h1><p>Monitoring pengguna, merchant, listing, dan transaksi.</p></div></div><div class="grid g4 admin-kpi-grid" style="margin-bottom:16px"><div class="card"><span class="muted">Total pembeli</span><div class="kpi">'+consumers+'</div></div><div class="card"><span class="muted">Merchant aktif</span><div class="kpi">'+act+'</div></div><div class="card"><span class="muted">Listing tayang</span><div class="kpi">'+liveList().length+'</div></div><div class="card"><span class="muted">Transaksi</span><div class="kpi">'+S.res.length+'</div></div></div>'
  +feeCard()
  +'<div class="card" style="margin-bottom:16px"><h2>Menunggu verifikasi ('+rev.length+')</h2>'+(rev.length?rev.map(m=>'<div class="sumrow"><span><b>'+esc(m.name)+'</b> · '+esc(m.address)+'<br>'+addrStatusLabel(m)+'</span><span><button class="soft" onclick="openAddressReview(\''+m.id+'\')">Cek alamat</button> <button class="okbtn" '+(m.addressStatus==='verified'?'':'disabled')+' onclick="approveMerchant(\''+m.id+'\')">Setujui</button> <button class="danger" onclick="rejectMerchant(\''+m.id+'\')">Tolak</button></span></div>').join(''):'<p class="muted">Tidak ada merchant yang menunggu verifikasi.</p>')+'</div>'
  +'<h2 style="margin-bottom:10px">Aktivitas terbaru</h2><div class="table-wrap"><table><thead><tr><th>Waktu</th><th>Aktivitas</th></tr></thead><tbody>'+S.log.slice(0,8).map(x=>'<tr><td>'+T(x.t)+'</td><td>'+esc(x.text)+'</td></tr>').join('')+'</tbody></table></div>');
}
function vAUsers(){
  return aShell('<div class="page-head"><div><h1>Pengguna</h1><p>Kelola akun pengguna platform.</p></div></div><div class="table-wrap"><table><thead><tr><th>Nama</th><th>Email</th><th>Peran</th><th>Lokasi</th><th>Status</th><th>Aksi</th></tr></thead><tbody>'+S.users.map(u=>'<tr><td>'+esc(u.name)+'</td><td>'+esc(u.email)+'</td><td>'+({consumer:'Pembeli',merchant:'Merchant',admin:'Admin'}[u.role])+'</td><td>'+esc(u.area||'-')+'</td><td>'+(u.active?'<span class="tag">Aktif</span>':'<span class="tag red">Nonaktif</span>')+'</td><td>'+(u.role==='admin'?'-':'<button class="soft" onclick="toggleUser(\''+u.id+'\')">'+(u.active?'Nonaktifkan':'Aktifkan')+'</button>')+'</td></tr>').join('')+'</tbody></table></div>');
}
function vAMerchants(){
  return aShell('<div class="page-head"><div><h1>Merchant</h1><p>Verifikasi alamat merchant terlebih dahulu, lalu kelola status akun usahanya.</p></div></div><div class="table-wrap"><table><thead><tr><th>Merchant</th><th>Alamat</th><th>Validasi alamat</th><th>Listing tayang</th><th>Rating</th><th>Status</th><th>Aksi</th></tr></thead><tbody>'+S.merchants.map(m=>{const n=S.listings.filter(l=>l.merchantId===m.id&&info(l).state==='live').length,a=avgRating(m.id);
    return '<tr><td>'+esc(m.name)+'</td><td>'+esc(m.address)+'</td><td>'+addrStatusLabel(m)+'</td><td>'+n+'</td><td>'+(a?'⭐ '+a:'-')+'</td><td>'+mStatusTag(m.status)+'</td><td>'+(m.status==='review'?'<button class="soft" onclick="openAddressReview(\''+m.id+'\')">Cek alamat</button> <button class="okbtn" '+(m.addressStatus==='verified'?'':'disabled')+' onclick="approveMerchant(\''+m.id+'\')">Setujui</button> <button class="danger" onclick="rejectMerchant(\''+m.id+'\')">Tolak</button>':m.status==='rejected'?'<button class="soft" onclick="reactivateMerchant(\''+m.id+'\')">Aktifkan</button>':addrStatusLabel(m))+'</td></tr>'}).join('')+'</tbody></table></div>');
}
function vATrans(){
  let list=S.res.slice().reverse();if(AF.status!=='all')list=list.filter(r=>r.status===AF.status);
  return aShell('<div class="page-head"><div><h1>Transaksi</h1><p>Monitoring seluruh transaksi di platform.</p></div></div><div class="toolbar"><select aria-label="Filter status" onchange="AF.status=this.value;render()">'+[['all','Semua status'],['active','Menunggu pickup'],['completed','Selesai'],['expired','Expired']].map(o=>'<option value="'+o[0]+'"'+(AF.status===o[0]?' selected':'')+'>'+o[1]+'</option>').join('')+'</select></div><div class="table-wrap"><table><thead><tr><th>ID</th><th>Pembeli</th><th>Merchant</th><th>Item</th><th>Total</th><th>Status</th><th>Waktu</th></tr></thead><tbody>'+list.map(r=>'<tr><td>'+r.id+'</td><td>'+esc(user(r.userId).name)+'</td><td>'+esc(merch(r.merchantId).name)+'</td><td>'+esc(r.name)+' x'+r.qty+'</td><td>'+rp(r.unit*r.qty)+'</td><td>'+statusTag(r.status)+'</td><td>'+T(r.createdAt)+'</td></tr>').join('')+'</tbody></table></div>');
}
