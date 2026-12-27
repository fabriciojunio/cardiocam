#!/usr/bin/env node
/**
 * Verifica o contraste WCAG 2.2 dos pares de tokens de cor declarados em contraste.json.
 * Uso: node scripts/verificar-contraste.mjs [caminho/tokens.css] [caminho/contraste.json]
 */
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const MINIMUM_RATIO = { text: 4.5, nonText: 3 };

const TOKEN_NAME = /^--[\w-]+$/;
const HEX_COLOR = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;
const MODE_LABEL = { light: 'claro', dark: 'escuro' };

export function parseCustomProperties(css) {
  const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const properties = new Map();
  for (const [, name, value] of withoutComments.matchAll(/(--[\w-]+)\s*:\s*([^;{}]+);/g)) {
    // Uma única definição por token garante que o tema venha só de light-dark(), sem sobrescritas escondidas.
    if (properties.has(name)) {
      throw new Error(`Token definido mais de uma vez: ${name}`);
    }
    properties.set(name, value.trim());
  }
  return properties;
}

function splitTopLevelArguments(argumentList) {
  const parts = [];
  let depth = 0;
  let current = '';
  for (const character of argumentList) {
    if (character === '(') depth += 1;
    if (character === ')') depth -= 1;
    if (character === ',' && depth === 0) {
      parts.push(current.trim());
      current = '';
      continue;
    }
    current += character;
  }
  parts.push(current.trim());
  return parts;
}

function expandShortHex(hex) {
  if (hex.length === 7) return hex.toLowerCase();
  return `#${[...hex.slice(1)].map((digit) => digit + digit).join('')}`.toLowerCase();
}

function resolveValue(value, mode, properties, chain) {
  const lightDark = value.match(/^light-dark\(([\s\S]*)\)$/);
  if (lightDark) {
    const branches = splitTopLevelArguments(lightDark[1]);
    if (branches.length !== 2) {
      throw new Error(`light-dark() precisa de dois valores em ${chain.at(-1)}`);
    }
    return resolveValue(mode === 'light' ? branches[0] : branches[1], mode, properties, chain);
  }
  const reference = value.match(/^var\((--[\w-]+)\)$/);
  if (reference) {
    return resolveColor(reference[1], mode, properties, chain);
  }
  if (HEX_COLOR.test(value)) {
    return expandShortHex(value);
  }
  throw new Error(
    `Valor não suportado em ${chain.at(-1)}: "${value}". Use hex (#rrggbb), var() ou light-dark().`,
  );
}

export function resolveColor(token, mode, properties, chain = []) {
  if (chain.includes(token)) {
    throw new Error(`Referência circular: ${[...chain, token].join(' -> ')}`);
  }
  const value = properties.get(token);
  if (value === undefined) {
    throw new Error(`Token não encontrado: ${token}`);
  }
  return resolveValue(value, mode, properties, [...chain, token]);
}

export function relativeLuminance(hex) {
  const [red, green, blue] = [1, 3, 5]
    .map((start) => parseInt(hex.slice(start, start + 2), 16) / 255)
    .map((channel) => (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4));
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

export function contrastRatio(firstHex, secondHex) {
  const [lighter, darker] = [relativeLuminance(firstHex), relativeLuminance(secondHex)].sort(
    (a, b) => b - a,
  );
  return (lighter + 0.05) / (darker + 0.05);
}

export function validatePairsConfig(config) {
  if (typeof config !== 'object' || config === null || Array.isArray(config)) {
    throw new Error('contraste.json precisa ser um objeto com as chaves "text" e "nonText".');
  }
  const unknownKeys = Object.keys(config).filter((key) => !Object.hasOwn(MINIMUM_RATIO, key));
  if (unknownKeys.length > 0) {
    throw new Error(`Chaves desconhecidas em contraste.json: ${unknownKeys.join(', ')}`);
  }
  for (const [kind, pairs] of Object.entries(config)) {
    const isValidList =
      Array.isArray(pairs) &&
      pairs.every(
        (pair) =>
          Array.isArray(pair) &&
          pair.length === 2 &&
          pair.every((token) => typeof token === 'string' && TOKEN_NAME.test(token)),
      );
    if (!isValidList) {
      throw new Error(`"${kind}" precisa ser uma lista de pares ["--frente", "--fundo"].`);
    }
  }
  if (Object.values(config).every((pairs) => pairs.length === 0)) {
    throw new Error('contraste.json precisa declarar pelo menos um par.');
  }
  return config;
}

export function checkContrast(css, pairsConfig) {
  const properties = parseCustomProperties(css);
  const config = validatePairsConfig(pairsConfig);
  const modes = css.includes('light-dark(') ? ['light', 'dark'] : ['light'];
  const results = [];
  for (const mode of modes) {
    for (const [kind, pairs] of Object.entries(config)) {
      for (const [foreground, background] of pairs) {
        const ratio = contrastRatio(
          resolveColor(foreground, mode, properties),
          resolveColor(background, mode, properties),
        );
        const minimum = MINIMUM_RATIO[kind];
        results.push({ mode, kind, foreground, background, ratio, minimum, passes: ratio >= minimum });
      }
    }
  }
  return results;
}

function formatResult({ mode, foreground, background, ratio, minimum, passes }) {
  const status = passes ? 'ok   ' : 'FALHA';
  return `${status} [${MODE_LABEL[mode]}] ${foreground} sobre ${background}: ${ratio.toFixed(2)}:1 (mínimo ${minimum}:1)`;
}

function main([tokensPath = 'src/styles/tokens.css', pairsPath = 'src/styles/contraste.json']) {
  const css = readFileSync(tokensPath, 'utf8');
  const pairsConfig = JSON.parse(readFileSync(pairsPath, 'utf8'));
  const results = checkContrast(css, pairsConfig);
  results.forEach((result) => console.log(formatResult(result)));
  const failures = results.filter((result) => !result.passes);
  console.log(`\n${results.length - failures.length} de ${results.length} combinações aprovadas.`);
  return failures.length === 0 ? 0 : 1;
}

const entryPoint = process.argv[1];
if (entryPoint && import.meta.url === pathToFileURL(entryPoint).href) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(`Erro: ${error.message}`);
    process.exitCode = 1;
  }
}
