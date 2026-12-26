export function actionEmailHtml(
  url: string,
  purpose: 'reset' | 'verify',
  minutes: number,
): string {
  const reset = purpose === 'reset';
  const title = reset ? 'Đặt lại mật khẩu' : 'Xác minh email';
  const description = reset
    ? 'Bạn vừa yêu cầu đặt lại mật khẩu cho tài khoản Orange Social. Nhấn nút bên dưới để tạo mật khẩu mới.'
    : 'Chào mừng bạn đến với Orange Social! Mở liên kết bên dưới rồi nhấn “Xác minh email” để xác nhận địa chỉ này thuộc về bạn.';
  const footer = reset
    ? 'Nếu bạn không yêu cầu đặt lại mật khẩu, hãy bỏ qua email này. Mật khẩu của bạn vẫn giữ nguyên.'
    : 'Nếu bạn không tạo tài khoản Orange Social, hãy bỏ qua email này.';
  const link = url
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');

  return `<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title} · Orange Social</title>
</head>
<body style="margin:0;background:#fff8f1;font-family:Arial,sans-serif;color:#302720">
  <div style="display:none;max-height:0;overflow:hidden">${title} · Liên kết có hiệu lực trong ${minutes} phút.</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#fff8f1">
    <tr><td align="center" style="padding:32px 12px">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:540px;table-layout:fixed;background:#ffffff;border:1px solid #f0e0d2;border-top:5px solid #ed671c;border-radius:18px">
        <tr><td style="padding:28px 6% 0;font-size:23px;font-weight:bold;color:#bd410e">Orange <span style="color:#302720">Social</span></td></tr>
        <tr><td style="padding:24px 6%;font-size:16px;line-height:1.55">
          <h1 style="margin:0 0 14px;font-size:26px;line-height:1.25">${title}</h1>
          <p style="margin:0">${description}</p>
          <table role="presentation" cellpadding="0" cellspacing="0" style="margin:24px 0 16px">
            <tr><td bgcolor="#bd410e" style="border-radius:10px">
              <a href="${link}" style="display:inline-block;border:14px solid #bd410e;border-width:14px 24px;border-radius:10px;color:#ffffff;text-decoration:none;font-size:16px;font-weight:bold;line-height:20px">${title}</a>
            </td></tr>
          </table>
          <p style="margin:0;font-size:14px">Liên kết chỉ dùng được <strong>một lần</strong> và hết hạn sau <strong>${minutes} phút</strong>. Đừng chia sẻ liên kết này với bất kỳ ai.</p>
          <p style="margin:22px 0 6px;font-size:14px;color:#675d55">Nếu nút không hoạt động, hãy sao chép đường dẫn sau và dán vào trình duyệt:</p>
          <a href="${link}" style="font-size:13px;line-height:1.5;color:#af3d0c;word-break:break-all;overflow-wrap:anywhere">${link}</a>
        </td></tr>
        <tr><td style="padding:18px 6%;border-top:1px solid #f0e0d2;background:#fffbf7;border-radius:0 0 18px 18px;color:#675d55;font-size:14px;line-height:1.55">
          ${footer}
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}
