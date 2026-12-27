/**
 * Tabela de medições guardadas.
 *
 * Nome e observação são texto digitado, e aqui entram sempre por `textContent`.
 * Montar a tabela com HTML em texto deixava uma observação virar marcação.
 */
import { listarMedicoes, listarPessoas, removerMedicao } from './armazenamento.js';

function elemento(nome, texto = '', atributos = {}) {
  const novo = document.createElement(nome);
  novo.textContent = texto;
  for (const [chave, valor] of Object.entries(atributos)) novo.setAttribute(chave, valor);
  return novo;
}

function formatarData(instante) {
  return new Date(instante).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
}

function linhaDe(medicao, aoRemover) {
  const linha = elemento('tr');
  const data = formatarData(medicao.instante);
  const botao = elemento('button', 'Remover', { class: 'remover', 'aria-label': `Remover medição de ${data}` });
  botao.addEventListener('click', () => {
    removerMedicao(medicao.id);
    aoRemover();
  });
  const acao = elemento('td');
  acao.append(botao);
  linha.append(
    elemento('td', data),
    elemento('td', medicao.pessoa || 'Sem nome'),
    elemento('td', Number(medicao.bpm).toFixed(0), { class: 'num' }),
    elemento('td', String(medicao.confianca)),
    elemento('td', medicao.observacao || ''),
    acao,
  );
  return linha;
}

function resumoDe(nome, lista) {
  const valores = lista.map((m) => Number(m.bpm));
  const media = valores.reduce((a, b) => a + b, 0) / valores.length;
  return `${nome}: ${lista.length} medições, média de ${media.toFixed(0)}, `
    + `mínima de ${Math.min(...valores).toFixed(0)} e máxima de ${Math.max(...valores).toFixed(0)} batimentos por minuto.`;
}

export function mostrarHistorico(el) {
  const todas = listarMedicoes();
  const pessoas = listarPessoas();
  el.contadorHistorico.textContent = todas.length;
  el.pessoasConhecidas.replaceChildren(...pessoas.map((p) => elemento('option', '', { value: p.nome })));

  const escolhida = el.filtroPessoa.value;
  el.filtroPessoa.replaceChildren(
    elemento('option', 'Todas', { value: '' }),
    ...pessoas.map((p) => elemento('option', `${p.nome} (${p.total})`, { value: p.nome })),
  );
  el.filtroPessoa.value = pessoas.some((p) => p.nome === escolhida) ? escolhida : '';

  const filtro = el.filtroPessoa.value;
  const lista = filtro ? todas.filter((m) => m.pessoa === filtro) : todas;
  el.historicoVazio.hidden = lista.length > 0;
  el.btnExportar.disabled = el.btnLimpar.disabled = todas.length === 0;
  el.tabela.replaceChildren(...lista.map((m) => linhaDe(m, () => mostrarHistorico(el))));

  el.resumoPessoa.hidden = !filtro || lista.length < 2;
  el.resumoPessoa.textContent = el.resumoPessoa.hidden ? '' : resumoDe(filtro, lista);
}
