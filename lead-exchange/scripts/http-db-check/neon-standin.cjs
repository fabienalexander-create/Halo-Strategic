// Local stand-in for Neon's HTTP query endpoint (POST /sql), backed by a real Postgres.
// Used only to reproduce production's HTTP database path locally. Counts requests.
const https = require('https'); const fs = require('fs');
const { Pool, types } = require(require('path').join(__dirname, '..', '..', 'node_modules', 'pg'));
const pool = new Pool({ connectionString: process.argv[2] });
const raw = { getTypeParser: () => (v) => v };
let count = 0;
async function run(client, q) {
  const r = await client.query({ text: q.query, values: q.params ?? [], rowMode: 'array', types: raw });
  return { fields: r.fields.map((f) => ({ name: f.name, dataTypeID: f.dataTypeID, tableID: f.tableID, columnID: f.columnID, dataTypeSize: f.dataTypeSize, dataTypeModifier: f.dataTypeModifier, format: 'text' })),
           command: r.command, rowCount: r.rowCount, rows: r.rows, rowAsArray: true };
}
https.createServer({ key: fs.readFileSync(process.env.CERT_DIR + '/key.pem'), cert: fs.readFileSync(process.env.CERT_DIR + '/cert.pem') }, (req, res) => {
  let body = ''; req.on('data', (c) => (body += c));
  req.on('end', async () => {
    count++;
    const client = await pool.connect();
    try {
      const j = JSON.parse(body);
      let out;
      if (j.queries) { await client.query('BEGIN'); out = { results: [] }; for (const q of j.queries) out.results.push(await run(client, q)); await client.query('COMMIT'); }
      else out = await run(client, j);
      res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(out));
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {});
      res.writeHead(400, { 'content-type': 'application/json' }); res.end(JSON.stringify({ message: e.message, code: e.code }));
    } finally { client.release(); }
  });
}).listen(443, '127.0.0.1', () => console.log('neon stand-in on 443'));
setInterval(() => fs.writeFileSync(process.env.CERT_DIR + '/count.txt', String(count)), 500);
