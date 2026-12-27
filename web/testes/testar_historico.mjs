/** O texto digitado pela pessoa nunca pode virar marcação na tabela. */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
let falhas = 0;
const verificar = (nome, passou) => {
  console.log(`  ${passou ? 'ok ' : 'FALHOU'} ${nome}`);
  if (!passou) falhas++;
};

/** Só o que o módulo usa do documento, guardando tudo como texto. */
class No {
  constructor(tag) { this.tag = tag; this.filhos = []; this.atributos = {}; this.textContent = ''; this.value = ''; }
  setAttribute(chave, valor) { this.atributos[chave] = valor; if (chave === 'value') this.value = valor; }
  append(...nos) { this.filhos.push(...nos); }
  replaceChildren(...nos) { this.filhos = nos; }
  addEventListener(tipo, fn) { this[tipo] = fn; }
  set innerHTML(_) { throw new Error('innerHTML não pode ser usado aqui'); }
}
const guardado = new Map();
globalThis.document = { createElement: (tag) => new No(tag) };
globalThis.localStorage = { getItem: (k) => guardado.get(k) ?? null, setItem: (k, v) => guardado.set(k, v) };

const { salvarMedicao, listarMedicoes } = await import('../js/armazenamento.js');
const { mostrarHistorico } = await import('../js/historico.js');

const ATAQUE = '<img src=x onerror=alert(1)>';
salvarMedicao({ pessoa: ATAQUE, observacao: ATAQUE, bpm: 72, confianca: 'alta' });
salvarMedicao({ pessoa: ATAQUE, observacao: '', bpm: 78, confianca: 'média' });
salvarMedicao({ pessoa: 'Ana', observacao: 'em repouso', bpm: 60, confianca: 'alta' });

const nomes = ['contadorHistorico', 'pessoasConhecidas', 'filtroPessoa', 'historicoVazio', 'btnExportar', 'btnLimpar', 'tabela', 'resumoPessoa'];
const el = Object.fromEntries(nomes.map((n) => [n, new No(n)]));

console.log('\nHistórico');
mostrarHistorico(el);
const celulas = el.tabela.filhos.flatMap((linha) => linha.filhos.map((c) => c.textContent));
verificar('mostra todas as medições', el.tabela.filhos.length === 3 && el.contadorHistorico.textContent === 3);
verificar('marcação digitada aparece como texto', celulas.filter((c) => c === ATAQUE).length === 3);

el.filtroPessoa.value = ATAQUE;
mostrarHistorico(el);
verificar('filtra por pessoa e resume', el.tabela.filhos.length === 2 && el.resumoPessoa.textContent.includes('média de 75'));

el.tabela.filhos[0].filhos.at(-1).filhos[0].click();
verificar('remover apaga só a medição escolhida', listarMedicoes().length === 2);

console.log('\nPolítica de segurança');
const paginas = readdirSync(RAIZ).filter((f) => f.endsWith('.html')).map((f) => readFileSync(join(RAIZ, f), 'utf8'));
verificar('nenhuma página tem script, estilo ou evento embutido, que a política bloquearia',
  paginas.every((h) => !/<style|\sstyle=|\son\w+=|<script(?![^>]*\ssrc=)/i.test(h)));

process.exit(falhas ? 1 : 0);
