const { query, get, run } = require('../db/database');
const bcrypt = require('bcrypt');
const crypto = require('crypto');
const config = require('../config/config');

// Стоимость bcrypt берём из config (BCRYPT_ROUNDS, по умолчанию 12).
function bcryptRounds() {
  return config.bcryptRounds || 12;
}

// The address, username or Google/Apple id got an account between the caller's check
// and our INSERT. `field` is the users column: email, username, google_id or apple_id.
class AccountTakenError extends Error {
  constructor(field) {
    super(`users.${field} is already taken`);
    this.name = 'AccountTakenError';
    this.field = field;
  }
}

const USERNAME_ATTEMPTS = 10;

// The only INSERT INTO users of the server. Two sign-ups may pass the "is it free" checks
// at the same moment, so the database decides here:
//  - email: compared without case inside the INSERT itself (the UNIQUE index is case-sensitive);
//  - username: nextUsername() gives another one when we derived it; a username the person
//    typed is never changed, that is AccountTakenError('username').
async function insertUser(row, nextUsername) {
  const columns = Object.keys(row);
  const sql = `INSERT INTO users (${columns.join(', ')})
    SELECT ${columns.map(() => '?').join(', ')}
    WHERE NOT EXISTS (SELECT 1 FROM users WHERE email = ? COLLATE NOCASE)`;
  const values = { ...row };
  for (let attempt = 1; ; attempt++) {
    let result;
    try {
      result = await run(sql, [...columns.map((c) => values[c]), values.email]);
    } catch (error) {
      const unique = /UNIQUE constraint failed: users\.(\w+)/.exec((error && error.message) || '');
      if (!unique) throw error;
      if (unique[1] !== 'username' || !nextUsername || attempt >= USERNAME_ATTEMPTS) {
        throw new AccountTakenError(unique[1]);
      }
      values.username = await nextUsername();
      continue;
    }
    if (!result.changes) throw new AccountTakenError('email');
    return { id: result.id, username: values.username };
  }
}

class User {
  // Создание пользователя. nextUsername — откуда взять другое имя, если это успели занять
  // (только когда имя выведено из почты, а не введено человеком).
  static async create(userData, { nextUsername } = {}) {
    try {
      // Хеширование пароля
      const derived = userData.kdfSalt && /^fm1\$[0-9a-f]{64}$/.test(userData.password);
      const hashedPassword = await bcrypt.hash(userData.password, derived ? config.tokenBcryptRounds : bcryptRounds());
      
      // Finman Vault (029): kdfSalt/kdfParams = the browser derives the key itself and
      // `password` is already the authToken (fm1$…), never the raw password.
      const fm1 = Boolean(userData.kdfSalt && userData.kdfParams);
      const created = await insertUser({
        username: userData.username,
        email: userData.email,
        password: hashedPassword,
        full_name: userData.fullName || '',
        ...(fm1 ? { kdf: 'fm1', kdf_salt: userData.kdfSalt, kdf_params: userData.kdfParams } : {})
      }, nextUsername);
      
      return { ...userData, ...created, password: undefined, kdf: fm1 ? 'fm1' : 'legacy' };
    } catch (error) {
      throw error;
    }
  }
  
  // Поиск пользователя по ID
  static async findById(id) {
    try {
      const user = await get(
        `SELECT id, username, email, full_name, created_at, updated_at,
                subscription_tier, stripe_customer_id, stripe_subscription_id, timezone,
                google_id, avatar_url, token_version, email_verified_at
         FROM users WHERE id = ?`,
        [id]
      );
      
      return user;
    } catch (error) {
      throw error;
    }
  }
  
  // Поиск пользователя по имени пользователя
  static async findByUsername(username) {
    try {
      const user = await get(
        `SELECT * FROM users WHERE username = ?`,
        [username]
      );
      
      return user;
    } catch (error) {
      throw error;
    }
  }
  
  // Поиск по Google-идентификатору
  static async findByGoogleId(googleId) {
    try {
      return await get('SELECT * FROM users WHERE google_id = ?', [googleId]);
    } catch (error) {
      throw error;
    }
  }

  static async findByAppleId(appleId) {
    return get('SELECT * FROM users WHERE apple_id = ?', [appleId]);
  }

  // Which sign-in methods the account has. Accounts created through Google or
  // Apple carry an unusable random password hash, so they have no password.
  static async authMethods(id) {
    const row = await get('SELECT google_id, apple_id FROM users WHERE id = ?', [id]);
    const google = Boolean(row && row.google_id);
    const apple = Boolean(row && row.apple_id);
    return { google, apple, password: Boolean(row) && !google && !apple };
  }

  // Account from Sign in with Apple. Apple has confirmed the address (it may be
  // a private relay address), so it is marked verified like a Google one.
  static async createFromApple({ appleId, email, fullName }) {
    const unusable = await bcrypt.hash(crypto.randomBytes(48).toString('hex'), bcryptRounds());
    const nextUsername = () => User.usernameFromEmail(email);
    const { id, username } = await insertUser({
      username: await nextUsername(), email, password: unusable, full_name: fullName || '', apple_id: appleId
    }, nextUsername);
    await run('UPDATE users SET email_verified_at = CURRENT_TIMESTAMP WHERE id = ?', [id]);
    return { id, username, email, fullName: fullName || '', appleId };
  }

  // Free username derived from an email ("anna.k@x.com" -> "anna_k", then
  // "anna_k_3f2a" on a clash). Matches the /register rule ^[a-zA-Z0-9_]{3,30}$.
  static async usernameFromEmail(email) {
    let base = String(email || '').split('@')[0].replace(/[^a-zA-Z0-9_]/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '');
    if (base.length < 3) base = (base + '_user').replace(/^_/, '');
    base = base.slice(0, 24);
    let username = base;
    for (let i = 0; i < 50; i++) {
      const clash = await get('SELECT id FROM users WHERE username = ? COLLATE NOCASE', [username]);
      if (!clash) return username;
      username = base + '_' + crypto.randomBytes(2).toString('hex');
    }
    return base + '_' + crypto.randomBytes(4).toString('hex');
  }

  // Создание пользователя из Google-профиля.
  // Пароль заполняется недостижимым случайным хешем: колонка NOT NULL,
  // но войти по паролю в такой аккаунт нельзя — сравнение никогда не совпадёт.
  static async createFromGoogle({ googleId, email, fullName, avatarUrl }) {
    const unusable = await bcrypt.hash(crypto.randomBytes(48).toString('hex'), bcryptRounds());

    const base = (email || '').split('@')[0].replace(/[^a-zA-Z0-9._-]/g, '') || 'user';
    const nextUsername = async () => {
      let username = base;
      for (let i = 0; i < 50; i++) {
        const clash = await get('SELECT id FROM users WHERE username = ?', [username]);
        if (!clash) break;
        username = base + '-' + crypto.randomBytes(2).toString('hex');
      }
      return username;
    };

    const { id, username } = await insertUser({
      username: await nextUsername(), email, password: unusable, full_name: fullName || '',
      google_id: googleId, avatar_url: avatarUrl || null
    }, nextUsername);
    // Google has confirmed the address (migration 022; older DBs lack the column).
    await run('UPDATE users SET email_verified_at = CURRENT_TIMESTAMP WHERE id = ?', [id]).catch(() => {});
    return { id, username, email, fullName, googleId };
  }

  // Привязка Google-аккаунта к существующему пользователю с тем же email
  static async linkGoogle(userId, googleId, avatarUrl) {
    await run('UPDATE users SET google_id = ?, avatar_url = COALESCE(?, avatar_url) WHERE id = ?',
      [googleId, avatarUrl || null, userId]);
    await run('UPDATE users SET email_verified_at = COALESCE(email_verified_at, CURRENT_TIMESTAMP) WHERE id = ?', [userId]).catch(() => {});
  }

  // Поиск пользователя по email. Регистр не учитываем: /register хранит email
  // как ввели, а Google отдаёт его в нижнем регистре — иначе вход через Google
  // создавал бы второй аккаунт на тот же адрес вместо привязки.
  static async findByEmail(email) {
    try {
      const user = await get(
        `SELECT * FROM users WHERE email = ? COLLATE NOCASE`,
        [email]
      );
      
      return user;
    } catch (error) {
      throw error;
    }
  }
  
  // Обновление данных пользователя
  static async update(id, userData) {
    try {
      let updateFields = [];
      let params = [];
      
      if (userData.email) {
        updateFields.push('email = ?');
        params.push(userData.email);
      }
      
      if (userData.fullName) {
        updateFields.push('full_name = ?');
        params.push(userData.fullName);
      }
      
      if (userData.password || userData.passwordHash) {
        const hashedPassword = userData.passwordHash || await bcrypt.hash(userData.password, bcryptRounds());
        updateFields.push('password = ?');
        params.push(hashedPassword);
        // Every token issued before the password change stops working.
        updateFields.push('token_version = COALESCE(token_version, 0) + 1');
      }
      
      updateFields.push('updated_at = CURRENT_TIMESTAMP');
      params.push(id);
      
      const result = await run(
        `UPDATE users SET ${updateFields.join(', ')} WHERE id = ?`,
        params
      );
      
      return result.changes > 0;
    } catch (error) {
      throw error;
    }
  }
  
  // AI opt-in (migration 017e). Until the user uses/enables AI, nothing about their
  // finances is sent to the AI provider. Missing column (pre-017e DB) reads as opted out.
  static async getAiOptIn(id) {
    try {
      const row = await get(`SELECT ai_opt_in FROM users WHERE id = ?`, [id]);
      return Boolean(row && Number(row.ai_opt_in) === 1);
    } catch (_) {
      return false;
    }
  }

  static async setAiOptIn(id, enabled) {
    const value = enabled ? 1 : 0;
    const result = await run(`UPDATE users SET ai_opt_in = ? WHERE id = ? AND ai_opt_in IS NOT ?`, [value, id, value]);
    return result.changes > 0;
  }

  static async hashPassword(password) {
    return bcrypt.hash(password, bcryptRounds());
  }

  // Проверка пароля
  static async verifyPassword(user, password) {
    try {
      return await bcrypt.compare(password, user.password);
    } catch (error) {
      throw error;
    }
  }
}

module.exports = User;
module.exports.AccountTakenError = AccountTakenError;
