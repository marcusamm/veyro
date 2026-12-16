// Run against the Wrangler dry-run bundle. No test below can contact the network.
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
const { default: worker } = await import(pathToFileURL(process.argv[2]));
const origin = 'https://aj.veyro.dk';
const requests = [];
globalThis.fetch = async (target, options) => {
  const request = new Request(target,options);
  requests.push(request);
  return Response.json({services:[],staff:[],bookingReady:true,slots:[]});
};
const request = (path, method = 'GET', base = origin) => worker.fetch(new Request(base+path,{
  method, headers:{Cookie:'test=demo', 'X-AJ-Token':'test'},
  ...(!['GET','HEAD'].includes(method) ? {body:'test'} : {}),
}),{});
for (const host of ['https://ajauto-slagelse.dk','https://www.ajauto-slagelse.dk','https://veyro.dk']) {
  assert.equal((await request('/','GET',host)).status,404);
  assert.equal((await request('/api/admin/login','POST',host)).status,404);
}
for (const path of ['/','/booking','/demo/api/slots','/demo/api/config','/demo/api/cars','/kontakt',
  '/api/bookings','/api/bookings/','/api/contact','/api/contact?x=1','/api/test-drive','/api/new']) {
  for (const method of ['POST','PUT','PATCH','DELETE']) assert.equal((await request(path,method)).status,405);
}
const booking = await request('/booking');
assert.match(booking.headers.get('Content-Security-Policy'),/form-action 'none'/);
assert.match(await booking.text(),/data-aj-demo="true"/);
assert.equal(requests.length,0);
const slot = '/api/slots?serviceId=1&date=2030-01-02&staffId=2';
await request('/demo/api/config');
await request('/demo'+slot+'&token=test');
await request('/demo/api/slots?serviceId=1%26token%3Ddemo&date=2030-01-02&staffId=2');
assert.deepEqual(requests.map(r=>r.url),[origin+'/api/config',origin+slot]);
for (const r of requests) {
  assert.equal(r.method,'GET');
  assert.equal(r.body,null);
  assert.equal(r.headers.get('Cookie'),null);
  assert.equal(r.headers.get('X-AJ-Token'),null);
}
console.log('Demo isolation passed');
