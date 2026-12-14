/* env.js: alamat backend API.
   - Dibuka dari komputer sendiri (localhost / file) -> backend lokal http://localhost:3000/api
   - Dibuka dari Netlify / domain lain               -> backend Railway
   Ganti RAILWAY_API bila URL Railway berubah. Isi window.NGEWARTEG_API_BASE = '' untuk memaksa mode demo lokal. */
(function(){
  var RAILWAY_API='https://backend-production-31631b48.up.railway.app/api';
  var h=location.hostname, local=location.protocol==='file:'||h==='localhost'||h==='127.0.0.1';
  if(window.NGEWARTEG_API_BASE===undefined)window.NGEWARTEG_API_BASE=local?'http://localhost:3000/api':RAILWAY_API;
})();
