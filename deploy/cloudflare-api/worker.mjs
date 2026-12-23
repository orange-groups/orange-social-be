export default {
  fetch(request, env) {
    const url = new URL(request.url);
    if (url.protocol !== 'https:') {
      url.protocol = 'https:';
      return Response.redirect(url, 308);
    }
    url.hostname = env.RAILWAY_HOST;
    url.port = '';
    const upstream = new Request(url, request);
    upstream.headers.delete('host');
    // Pass through Socket.IO upgrades, streaming bodies and Set-Cookie headers.
    return fetch(upstream, { redirect: 'manual', cache: 'no-store' });
  },
};
