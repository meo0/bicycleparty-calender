const resendPkg = require('resend');
const config = require('../config');
const dt = require('../util/dateTime');

// Convert a nodemailer-style address (string or { name, address }) to a plain email string.
function toEmailString(addr) {
  if (!addr) return undefined;
  if (typeof addr === 'string') return addr;
  return addr.address;
}

module.exports = function patchEmailer(emailer) {
  const upstreamInit = emailer.initMail.bind(emailer);
  const upstreamSend = emailer.sendMail.bind(emailer);
  let cachedKey;
  let resendClient;

  function getClient() {
    if (!config.resendApiKey) return null;
    if (!resendClient || cachedKey !== config.resendApiKey) {
      cachedKey = config.resendApiKey;
      resendClient = new resendPkg.Resend(config.resendApiKey);
    }
    return resendClient;
  }

  emailer.initMail = function initMail() {
    if (config.resendApiKey) return Promise.resolve('Resend API');
    return upstreamInit();
  };

  emailer.sendMail = function sendMail(email, ...logArgs) {
    const resend = getClient();
    if (!resend) return upstreamSend(email, ...logArgs);

    return resend.emails.send({
      from: toEmailString(email.from),
      to: [toEmailString(email.to)],
      bcc: email.bcc ? [toEmailString(email.bcc)] : undefined,
      replyTo: toEmailString(email.replyTo),
      subject: email.subject,
      text: email.text,
      html: email.html,
    }).then(info => {
      if (info && info.error) {
        throw new Error(`Email delivery failed: ${info.error.name || 'Resend error'}`);
      }
      const date = dt.getNow().toString();
      const logMessage = `Sent email ${date}:\n` + JSON.stringify(logArgs, null, ' ');
      console.log(config.production ? `Email accepted ${date}` : logMessage);
      return true;
    });
  };
};
