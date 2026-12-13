// Data contoh pengujian KAmart (dibuat ulang sebelum setiap putaran).
const B=process.env.API||'http://localhost:3999',tok=require('fs').readFileSync(process.env.TOK||'tok.txt','utf8').trim();const {execSync}=require('child_process');
const H={authorization:'Bearer '+tok,'content-type':'application/json'};
const j=async(m,u,b)=>{const r=await fetch(B+u,{method:m,headers:H,body:b?JSON.stringify(b):undefined});const t=await r.json().catch(()=>({}));if(r.status>=300)throw new Error(u+' '+r.status+' '+JSON.stringify(t));return t};
(async()=>{
  const P=[['M001','Chitato 68g','Makanan',8500,11000,30],['D001','Good Day Cappuccino','Minuman',3000,4000,40],['D002','Le Minerale 600ml','Minuman',3000,4000,15],
    ['D003','Teh Pucuk 350ml','Minuman',3000,4000,24],['B001','Gula Pasir 1kg','Sembako',16000,18000,5],['B002','Minyak Goreng 1L','Sembako',17000,19000,8],['R002','Roti Sobek Coklat','Makanan',7000,9000,0],['C001','Sampoerna Mild 16','Rokok',30000,33000,10]];
  for(const [kode,name,cat,modal,jual,st] of P){await j('PUT','/api/admin/products/'+kode,{name,cat,unit:'pcs',modal,jual,min:2,online:true,isNew:true});if(st)await j('POST','/api/admin/stockin',{date:'2026-11-10',kode,qty:st,harga:modal,tempat:'Grosir Sinar'})}
  await j('POST','/api/admin/stockin',{date:'2026-11-10',kode:'G001',qty:20,harga:800,tempat:'Grosir Sinar'});
  // Semua produk di atas dianggap sudah ada sejak 10 November 2026 (sebelum fitur poster katalog).
  try{execSync(`psql "${process.env.DATABASE_URL}" -qc "UPDATE products SET created_at=now() - interval '23 days'"`,{stdio:'ignore'})}catch(e){}
  const m=(await j('GET','/api/admin/data')).master;
  m.tunai={...m.tunai,aktif:true,rekeningList:[{label:'Bank Mandiri',nomor:'1112223334445',atas:'TOKO UJI',qr:true},{label:'BCA',nomor:'1234567890',atas:'TOKO UJI',qr:false},{label:'DANA',nomor:'081200001111',atas:'TOKO UJI',qr:true}]};
  await j('PUT','/api/admin/master',{master:m});
  const d=await j('GET','/api/admin/data');console.log('produk',d.products.length,'rekening',d.master.tunai.rekeningList.length,'aktif',d.master.tunai.aktif);
})().catch(e=>{console.error(e.message);process.exit(1)});
