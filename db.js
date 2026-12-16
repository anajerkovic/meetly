import pg from 'pg';

// One pool of connections for the whole app. Settings come from .env (see .env.example).
export const pool = new pg.Pool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT ?? 5432),
  database: process.env.DB_NAME,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
});

/**
 * Runs one SQL query. Values always go in as $1, $2... parameters, never glued into
 * the SQL string, so user input cannot change the query (SQL injection).
 * @returns {Promise<object[]>} the rows
 */
export async function query(sql, params = []) {
  const result = await pool.query(sql, params);
  return result.rows;
}

/** The first row, or null. */
export async function queryOne(sql, params = []) {
  const rows = await query(sql, params);
  return rows[0] ?? null;
}

/**
 * Runs several queries as one transaction: either all of them are saved or none.
 * `work` gets a client whose .query() works like pool.query().
 */
export async function transaction(work) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
