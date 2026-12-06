/**
 * The proxy's whitelist of tile parameters ($raster_args_ok), read from
 * scripts/nginx/default.conf itself, so a test of "the proxy lets this
 * through" cannot drift from what nginx really checks.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export function proxyAccepts() {
  const conf = readFileSync(resolve(process.cwd(), '../scripts/nginx/default.conf'), 'utf8')   // vitest runs in app/;
  const map = conf.slice(conf.indexOf('map $args $raster_args_ok'));
  const pattern = /"~(\^[^"]*\$)"\s+1;/.exec(map);
  if (!pattern) throw new Error('no $raster_args_ok pattern found in scripts/nginx/default.conf');
  // The first parameter and the ones after it are checked against two copies
  // of the list of names: a name added to only one would pass in some orders.
  const lists = [...pattern[1].matchAll(/\(\?:([a-z_|]+)\)=/g)].map((m) => m[1]);
  if (lists.length !== 2 || lists[0] !== lists[1]) {
    throw new Error(`the two parameter lists in $raster_args_ok differ: ${lists.join(' / ')}`);
  }
  // nginx regexes are PCRE; this one uses nothing JavaScript lacks.
  return new RegExp(pattern[1]);
}
