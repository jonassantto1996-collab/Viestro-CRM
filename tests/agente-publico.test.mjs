import test from 'node:test';
import assert from 'node:assert/strict';
import {agentePublico, agenteValido} from '../lib/agente.mjs';

test('agente para a equipe: só ligado, modo, atendentes e modelos; nenhum texto do prompt', () => {
  const completo = {enabled: true, mode: 'automatico', name: 'Bia', tone: 'acolhedor', knowledge: 'SEGREDO da base', sales: 'SEGREDO do roteiro',
    handoff: 'SEGREDO', funnel: 'SEGREDO', attendants: ['Agna', 'Cleudo'], attendant_phones: {Agna: '5594999990000'},
    number_owners: {'5594999990001': 'Agna'}, model: 'avancado', photos: {'ZUB L70': 'https://x.invalid/z.jpg', 'X16': 'https://x.invalid/x.jpg'}};
  const p = agentePublico(completo);
  assert.deepEqual(p, {enabled: true, mode: 'automatico', attendants: ['Agna', 'Cleudo'], models: ['X16', 'ZUB L70']});
  assert.doesNotMatch(JSON.stringify(p), /SEGREDO|5594|avancado|https/);
  assert.equal(agentePublico(undefined), undefined);
  assert.equal(agentePublico('texto'), undefined);
  // O resumo nunca vira configuração válida de agente (não dá para salvar por cima com ele)
  assert.equal(agenteValido(p), false);
});
