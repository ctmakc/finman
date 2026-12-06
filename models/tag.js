const { query, get, run } = require('../db/database');

class Tag {
  // Создать тег
  static async create(userId, name, color = '#5D5CDE') {
    try {
      const result = await run(
        `INSERT INTO tags (user_id, name, color) VALUES (?, ?, ?)`,
        [userId, name.trim(), color]
      );
      return this.findById(result.id, userId);
    } catch (error) {
      if (error.message.includes('UNIQUE')) {
        return { error: true, message: 'A tag with this name already exists' };
      }
      throw error;
    }
  }

  // Найти по ID
  static async findById(id, userId) {
    return get(`SELECT * FROM tags WHERE id = ? AND user_id = ?`, [id, userId]);
  }

  // Получить все теги пользователя
  static async findByUserId(userId) {
    return query(
      `SELECT t.*, COUNT(tt.transaction_id) as usage_count
       FROM tags t
       LEFT JOIN transaction_tags tt ON t.id = tt.tag_id
       WHERE t.user_id = ?
       GROUP BY t.id
       ORDER BY usage_count DESC, t.name ASC`,
      [userId]
    );
  }

  // Обновить тег
  static async update(id, userId, data) {
    const { name, color } = data;
    const fields = [];
    const values = [];

    if (name !== undefined) {
      fields.push('name = ?');
      values.push(name.trim());
    }
    if (color !== undefined) {
      fields.push('color = ?');
      values.push(color);
    }

    if (fields.length === 0) return true;

    values.push(id, userId);

    try {
      await run(
        `UPDATE tags SET ${fields.join(', ')} WHERE id = ? AND user_id = ?`,
        values
      );
      return true;
    } catch (error) {
      if (error.message.includes('UNIQUE')) {
        return { error: true, message: 'A tag with this name already exists' };
      }
      throw error;
    }
  }

  // Удалить тег
  static async delete(id, userId) {
    const result = await run(
      `DELETE FROM tags WHERE id = ? AND user_id = ?`,
      [id, userId]
    );
    return result.changes > 0;
  }

  // Tags as the person types them: «towels, cottage» or ['towels','cottage'] -> unique names
  // (case-insensitive), at most 12, each one line of at most 40 chars. undefined -> undefined.
  static cleanNames(v) {
    if (v === undefined) return undefined;
    if (v === null) return [];
    const list = Array.isArray(v) ? v : String(v).split(',');
    const seen = new Set();
    const out = [];
    for (const raw of list) {
      const name = String(raw == null ? '' : raw).replace(/[\u0000-\u001f\u007f#]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
      if (!name || seen.has(name.toLowerCase())) continue;
      seen.add(name.toLowerCase());
      out.push(name);
      if (out.length >= 12) break;
    }
    return out;
  }

  // Replace a transaction's tags by names; a name the person never used before becomes a tag
  // (matched case-insensitively against the existing ones). Only the owner's transaction is touched.
  static async setTransactionTagNames(transactionId, userId, names) {
    const own = await get('SELECT id FROM transactions WHERE id = ? AND user_id = ?', [transactionId, userId]);
    if (!own) return [];
    const existing = await query('SELECT id, name FROM tags WHERE user_id = ?', [userId]);
    const byName = new Map(existing.map((t) => [String(t.name).toLowerCase(), t]));
    const ids = [];
    for (const name of names) {
      let tag = byName.get(name.toLowerCase());
      if (!tag) {
        const r = await run('INSERT OR IGNORE INTO tags (user_id, name) VALUES (?, ?)', [userId, name]);
        tag = r.changes ? { id: r.id, name } : await get('SELECT id, name FROM tags WHERE user_id = ? AND name = ?', [userId, name]);
        if (!tag) continue;
        byName.set(name.toLowerCase(), tag);
      }
      ids.push(tag.id);
    }
    await run('DELETE FROM transaction_tags WHERE transaction_id = ?', [transactionId]);
    for (const id of ids) {
      await run('INSERT OR IGNORE INTO transaction_tags (transaction_id, tag_id) VALUES (?, ?)', [transactionId, id]);
    }
    return names;
  }

  // Tag names of many transactions at once: Map(transactionId -> [name, …]).
  static async namesFor(transactionIds) {
    const map = new Map();
    const ids = [...new Set(transactionIds.filter((x) => x != null))];
    for (let i = 0; i < ids.length; i += 400) {
      const chunk = ids.slice(i, i + 400);
      const rows = await query(
        `SELECT tt.transaction_id AS tx, t.name FROM transaction_tags tt JOIN tags t ON t.id = tt.tag_id
          WHERE tt.transaction_id IN (${chunk.map(() => '?').join(',')}) ORDER BY t.name`,
        chunk
      );
      for (const r of rows) {
        if (!map.has(r.tx)) map.set(r.tx, []);
        map.get(r.tx).push(r.name);
      }
    }
    return map;
  }

  // Добавить тег к транзакции
  static async addToTransaction(transactionId, tagId) {
    try {
      await run(
        `INSERT OR IGNORE INTO transaction_tags (transaction_id, tag_id) VALUES (?, ?)`,
        [transactionId, tagId]
      );
      return true;
    } catch (error) {
      console.error('Error adding tag:', error);
      return false;
    }
  }

  // Удалить тег из транзакции
  static async removeFromTransaction(transactionId, tagId) {
    await run(
      `DELETE FROM transaction_tags WHERE transaction_id = ? AND tag_id = ?`,
      [transactionId, tagId]
    );
    return true;
  }

  // Установить теги для транзакции (заменяет все существующие)
  // userId: only the caller's own tags are attached; foreign ids are ignored.
  static async setTransactionTags(transactionId, tagIds, userId) {
    const own = await query(`SELECT id FROM tags WHERE user_id = ?`, [userId]);
    const allowed = new Set(own.map(t => String(t.id)));
    tagIds = tagIds.filter(id => allowed.has(String(id)));

    // Удаляем старые теги
    await run(
      `DELETE FROM transaction_tags WHERE transaction_id = ?`,
      [transactionId]
    );

    // Добавляем новые
    for (const tagId of tagIds) {
      await this.addToTransaction(transactionId, tagId);
    }

    return true;
  }

  // Получить теги транзакции
  static async getTransactionTags(transactionId) {
    return query(
      `SELECT t.* FROM tags t
       JOIN transaction_tags tt ON t.id = tt.tag_id
       WHERE tt.transaction_id = ?
       ORDER BY t.name`,
      [transactionId]
    );
  }

  // Получить транзакции по тегу
  static async getTransactionsByTag(tagId, userId, limit = 100) {
    return query(
      `SELECT tr.* FROM transactions tr
       JOIN transaction_tags tt ON tr.id = tt.transaction_id
       WHERE tt.tag_id = ? AND tr.user_id = ?
       ORDER BY tr.date DESC
       LIMIT ?`,
      [tagId, userId, limit]
    );
  }

  // Найти или создать тег по имени
  static async findOrCreate(userId, name, color = '#5D5CDE') {
    let tag = await get(
      `SELECT * FROM tags WHERE user_id = ? AND name = ?`,
      [userId, name.trim()]
    );

    if (!tag) {
      const result = await this.create(userId, name, color);
      if (result.error) return null;
      tag = result;
    }

    return tag;
  }

  // Получить популярные теги
  static async getPopular(userId, limit = 10) {
    return query(
      `SELECT t.*, COUNT(tt.transaction_id) as usage_count
       FROM tags t
       JOIN transaction_tags tt ON t.id = tt.tag_id
       WHERE t.user_id = ?
       GROUP BY t.id
       ORDER BY usage_count DESC
       LIMIT ?`,
      [userId, limit]
    );
  }

  // Поиск тегов
  static async search(userId, searchTerm) {
    return query(
      `SELECT * FROM tags
       WHERE user_id = ? AND name LIKE ?
       ORDER BY name`,
      [userId, `%${searchTerm}%`]
    );
  }

  // Статистика по тегу
  static async getTagStats(tagId, userId) {
    const stats = await get(
      `SELECT
         COUNT(*) as transaction_count,
         SUM(CASE WHEN tr.type = 'income' THEN tr.amount ELSE 0 END) as total_income,
         SUM(CASE WHEN tr.type = 'expense' THEN ABS(tr.amount) ELSE 0 END) as total_expense
       FROM transactions tr
       JOIN transaction_tags tt ON tr.id = tt.transaction_id
       WHERE tt.tag_id = ? AND tr.user_id = ?`,
      [tagId, userId]
    );

    return {
      transactionCount: stats.transaction_count || 0,
      totalIncome: stats.total_income || 0,
      totalExpense: stats.total_expense || 0
    };
  }
}

module.exports = Tag;
