// An enterprise's own Microsoft SQL Server / Azure SQL database as its data store.
// One table, one row per record; every statement is limited to the enterprise's tenant id.
import dns from 'node:dns/promises';
import net from 'node:net';
import sql from 'mssql';

export const STATEMENTS = {
  create: `IF OBJECT_ID(N'dbo.aitp_records', N'U') IS NULL
CREATE TABLE dbo.aitp_records (
  tenant_id  nvarchar(64)  NOT NULL,
  collection nvarchar(64)  NOT NULL,
  record_id  nvarchar(128) NOT NULL,
  doc        nvarchar(max) NOT NULL,
  updated_at datetime2     NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT pk_aitp_records PRIMARY KEY (tenant_id, collection, record_id)
);`,
  load: 'SELECT collection, record_id, doc FROM dbo.aitp_records WHERE tenant_id = @tenant',
  upsert: `UPDATE dbo.aitp_records SET doc = @doc, updated_at = SYSUTCDATETIME() WHERE tenant_id = @tenant AND collection = @coll AND record_id = @id;
IF @@ROWCOUNT = 0 INSERT INTO dbo.aitp_records (tenant_id, collection, record_id, doc) VALUES (@tenant, @coll, @id, @doc);`,
  remove: 'DELETE FROM dbo.aitp_records WHERE tenant_id = @tenant AND collection = @coll AND record_id = @id',
  clear: 'DELETE FROM dbo.aitp_records WHERE tenant_id = @tenant',
};

const privateAddress = (ip) => (net.isIPv4(ip)
  ? /^(0\.|10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(ip)
  : /^(::|f[cd]|fe[89ab])/i.test(ip));

/** The hosted API must not be usable to probe its own network. */
async function checkHost(host) {
  if (process.env.ALLOW_PRIVATE_DB_HOSTS === '1') return;
  const addresses = net.isIP(host) ? [{ address: host }] : await dns.lookup(host, { all: true });
  if (!addresses.length || addresses.some((a) => privateAddress(a.address))) throw new Error('The database server must have a public address');
}

export function clean(input) {
  const server = String(input?.server || '').trim().replace(/^tcp:/i, '').replace(/,\d+$/, '');
  const database = String(input?.database || '').trim();
  const user = String(input?.user || '').trim();
  const port = Number(input?.port) || 1433;
  if (!/^[a-z0-9.-]+$/i.test(server)) throw new Error('Enter the server name, for example yourserver.database.windows.net');
  if (!database || !user) throw new Error('Enter the database name and user name');
  if (port < 1 || port > 65535) throw new Error('The port is not valid');
  return { server, port, database, user };
}

export const location = (c) => `${c.server.toLowerCase()}:${c.port}/${c.database.toLowerCase()}`;

export function sqlStore(config, password, driver = sql) {
  let pool;
  const connect = async () => {
    if (pool?.connected) return pool;
    await checkHost(config.server);
    pool = new driver.ConnectionPool({
      server: config.server, port: config.port, database: config.database, user: config.user, password,
      options: { encrypt: true, trustServerCertificate: false }, connectionTimeout: 15000, requestTimeout: 60000, pool: { max: 4, min: 0 },
    });
    await pool.connect();
    return pool;
  };
  const request = (target, params) => {
    const r = new driver.Request(target);
    for (const [name, value] of Object.entries(params)) r.input(name, driver.NVarChar(name === 'doc' ? driver.MAX : 128), value);
    return r;
  };
  const inTransaction = async (work) => {
    const tx = new driver.Transaction(await connect());
    await tx.begin();
    try {
      await work(tx);
      await tx.commit();
    } catch (e) {
      await tx.rollback().catch(() => {});
      throw e;
    }
  };
  const write = async (tx, tenant, op) => {
    const key = { tenant, coll: op.coll, id: op.id };
    if (op.type === 'delete') await request(tx, key).query(STATEMENTS.remove);
    else await request(tx, { ...key, doc: JSON.stringify(op.doc) }).query(STATEMENTS.upsert);
  };

  return {
    /** Connects and makes sure the table exists. */
    async test() {
      await request(await connect(), {}).query(STATEMENTS.create);
    },
    async load(tenant) {
      const { recordset } = await request(await connect(), { tenant }).query(STATEMENTS.load);
      return recordset.map((r) => ({ coll: r.collection, row: JSON.parse(r.doc) }));
    },
    async apply(tenant, ops) {
      await inTransaction(async (tx) => { for (const op of ops) await write(tx, tenant, op); });
    },
    /** Make the table hold exactly these records for the enterprise (all or nothing). */
    async replace(tenant, records) {
      await this.test();
      await inTransaction(async (tx) => {
        await request(tx, { tenant }).query(STATEMENTS.clear);
        for (const { coll, row } of records) await write(tx, tenant, { type: 'set', coll, id: row.id, doc: row });
      });
    },
    async clear(tenant) {
      await request(await connect(), { tenant }).query(STATEMENTS.clear);
    },
    async close() {
      await pool?.close().catch(() => {});
    },
  };
}
