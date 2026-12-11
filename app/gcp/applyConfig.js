// Fork & GCP configuration overrides kept separate from upstream app/config.js
// so upstream merges stay minimal.
function env(name, fallback) {
  return process.env[name] ?? fallback;
}

module.exports = function applyConfig(config) {
  config.production = env('NODE_ENV') === 'production';
  config.autoInitializeDb = env('AUTO_INITIALIZE_DB', 'true') === 'true';
  config.site.listen = Number(env('PORT', env('NODE_PORT', config.site.listen)));
  config.db.engine = env('MYSQL_ENGINE', 'InnoDB');
  config.image.bucket = env('GCS_BUCKET');

  if (config.smtp) {
    const port = Number(env('SMTP_PORT', config.smtp.port));
    const secure = process.env.SMTP_SECURE !== undefined
      ? process.env.SMTP_SECURE === 'true'
      : port === 465;
    config.smtp.port = port;
    config.smtp.secure = secure;
  }

  if (config.db.type === 'mysql' && !config.isTesting) {
    config.db.connect.port = Number(env('MYSQL_PORT', config.db.connect.port));
    const socketPath = env('MYSQL_SOCKET_PATH');
    if (socketPath) config.db.connect.socketPath = socketPath;
  }

  const publicSiteUrl = env('PUBLIC_SITE_URL');
  const publicApiUrl = env('PUBLIC_API_URL');
  const upstreamSiteUrl = config.site.url.bind(config.site);

  config.site.url = (...parts) => {
    if (parts[0] === 'api' && publicApiUrl) {
      return new URL(parts.slice(1).join('/'), publicApiUrl.replace(/\/?$/, '/')).toString();
    }
    if (publicSiteUrl) {
      const base = publicSiteUrl.replace(/\/+$/, '') + config.site.path;
      return base + parts.join('/');
    }
    return upstreamSiteUrl(...parts);
  };

  // Preserve upstream golden fixtures when running `npm test`; apply Bicycle Party
  // branding for all dev and production runs.
  if (!config.isTesting) {
    config.site.name = 'Bicycle Party';
    if (Array.isArray(config.site.devEndpoints)) {
      config.site.devEndpoints = config.site.devEndpoints.filter(ep => ep.url !== '/socialapi');
    }

    const fromAddress = env('MAIL_FROM', env('SMTP_USER', 'contact@example.com'));
    const replyAddress = env('MAIL_REPLY_TO', fromAddress);
    config.email.sender = { name: 'Bicycle Party', address: fromAddress };
    config.email.support = replyAddress;
    config.email.moderator = replyAddress;

    config.cal.pedalp = {
      name: 'Bicycle Party 特別イベントカレンダー',
      desc: '特別イベント期間中の自転車イベントを探そう！',
      guid: 'event@bicycleparty.example.com',
      filename: 'bicycleparty-event-calendar',
    };
    config.cal.shift = {
      name: 'Bicycle Party コミュニティカレンダー',
      desc: '年間を通じた自転車イベントを探そう。',
      guid: 'community@bicycleparty.example.com',
      filename: 'bicycleparty-calendar',
    };
    config.cal.base.prod = '-//bicycleparty.example.com//NONSGML bicycleparty-cal v1.0//JP';
  }
};
