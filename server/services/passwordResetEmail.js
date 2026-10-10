// Table layout and inline styles support email clients without external assets.
export function buildPasswordResetEmail(otp) {
  if (typeof otp !== 'string' || !/^\d{6}$/.test(otp)) {
    throw new Error('A six-digit reset code is required');
  }
  return {
    subject: 'Project-X password reset code',
    text: `Reset your Project-X password\n\nWe received a request to reset your password.\n\nYour reset code: ${otp}\n\nReturn to the Project-X password reset screen, enter this code, and choose a new password.\n\nThis code expires in 10 minutes and can be used once. If you request another code, only the newest code will work.\n\nDidn't request this? You can ignore this email. Your password will stay unchanged unless the reset is completed.\n\nKeep this code private. Project-X will never ask you to share it by email.\n\nProject-X | Campus Registry\nThis is an automated account security message.`,
    html: `<!doctype html>
<html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Reset your Project-X password</title></head>
<body style="margin:0;padding:0;background-color:#f3f2ed;font-family:Arial,Helvetica,sans-serif;color:#21332f;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">Your one-time password reset code expires in 10 minutes.</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#f3f2ed;"><tr><td align="center" style="padding:40px 16px;">
<table role="presentation" width="560" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:560px;">
<tr><td style="padding:0 0 24px;color:#174e47;font-size:24px;font-weight:bold;letter-spacing:-1px;">Project-X<span style="color:#bb9855;">.</span><br><span style="font-size:10px;letter-spacing:2px;font-weight:normal;color:#65726d;">CAMPUS REGISTRY</span></td></tr>
<tr><td style="background-color:#fffefa;border:1px solid #dedfd6;border-top:4px solid #174e47;border-radius:12px;padding:36px 32px;">
<p style="margin:0 0 14px;color:#65726d;font-size:10px;font-weight:bold;letter-spacing:2px;">ACCOUNT SECURITY</p>
<h1 style="margin:0 0 18px;font-family:Georgia,'Times New Roman',serif;font-weight:normal;font-size:32px;line-height:1.2;color:#21332f;">A fresh start for<br>your password.</h1>
<p style="margin:0 0 26px;font-size:15px;line-height:1.7;color:#65726d;">We received a request to reset your Project-X password. Use the code below to continue.</p>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr><td align="center" style="background-color:#edf3ef;border:1px solid #d6e3db;border-radius:8px;padding:22px 12px;">
<p style="margin:0 0 10px;font-size:10px;letter-spacing:2px;font-weight:bold;color:#174e47;">YOUR RESET CODE</p>
<p style="margin:0;font-family:'Courier New',monospace;font-size:36px;font-weight:bold;letter-spacing:8px;color:#174e47;">${otp}</p>
<p style="margin:12px 0 0;font-size:12px;color:#65726d;">Expires in 10 minutes &middot; One-time use</p>
</td></tr></table>
<p style="margin:24px 0 12px;font-size:14px;line-height:1.7;color:#21332f;">Return to the Project-X password reset screen, enter this code, and choose a new password.</p>
<p style="margin:0 0 26px;font-size:12px;line-height:1.7;color:#65726d;">Requested another code? Only the newest code will work.</p>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr><td style="border-top:1px solid #e5e5dc;padding-top:22px;">
<p style="margin:0 0 8px;font-size:14px;font-weight:bold;color:#21332f;">Didn't request this?</p>
<p style="margin:0;font-size:12px;line-height:1.7;color:#65726d;">You can ignore this email. Your password will stay unchanged unless the reset is completed.</p>
</td></tr></table>
</td></tr>
<tr><td align="center" style="padding:24px 16px 0;">
<p style="margin:0 0 8px;font-size:12px;line-height:1.6;color:#65726d;">Keep this code private. Project-X will never ask you to share it by email.</p>
<p style="margin:0;font-size:10px;line-height:1.6;color:#65726d;">Project-X &middot; Campus Registry<br>This is an automated account security message.</p>
</td></tr></table>
</td></tr></table></body></html>`,
  };
}
