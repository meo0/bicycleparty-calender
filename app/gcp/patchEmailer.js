const config = require('../config');

module.exports = function patchEmailer(emailer) {
  const upstreamSend = emailer.sendMail.bind(emailer);

  emailer.sendMail = function sendMail(email, ...logArgs) {
    // Prevent organizer addresses and secret edit URLs from appearing in production logs.
    return config.production
      ? upstreamSend(email)
      : upstreamSend(email, ...logArgs);
  };
};
