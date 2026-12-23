// Stand only: node -r ./test/e2e/mail-stub.cjs server.js — letters go to the file $MAIL, not to the provider.
const fs = require('fs');
const axios = require('axios');
const real = axios.post.bind(axios);
axios.post = async (url, body, opts) => {
  if (!String(url).startsWith('https://api.resend.com/')) return real(url, body, opts);
  fs.appendFileSync(process.env.MAIL, JSON.stringify(body) + '\n');
  return { data: { id: 'stub' } };
};
