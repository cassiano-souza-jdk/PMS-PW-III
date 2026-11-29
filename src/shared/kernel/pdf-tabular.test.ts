import { describe, expect, it } from 'vitest';
import { encodePdfWinAnsiLiteral, generateTabularPdf } from './pdf-tabular';

describe('Shared PDF 1.4 Tabular Kernel (ADR-0015 DN-05)', () => {
  it('generates valid PDF 1.4 header, Type1 Helvetica fonts, xref table and %%EOF footer', () => {
    const bytes = generateTabularPdf({
      title: 'Relatorio de Auditoria',
      subtitleLines: ['Organizacao: Acme Corp', { text: 'Escopo: Organizacional', fontSize: 8 }],
      columns: [
        { key: 'id', label: 'ID' },
        { key: 'event', label: 'Evento' },
      ],
      rows: [{ id: 'evt-1', event: 'LOGIN_SUCCESS' }],
    });

    const text = new TextDecoder('latin1').decode(bytes);
    expect(text.startsWith('%PDF-1.4\n')).toBe(true);
    expect(text).toContain('/Type /Catalog /Pages 2 0 R');
    expect(text).toContain('/BaseFont /Helvetica /Encoding /WinAnsiEncoding');
    expect(text).toContain('/BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding');
    expect(text).toContain('/Count 1');
    expect(text).toContain('xref\n0 7\n0000000000 65535 f \n');
    expect(text).toContain('trailer\n<< /Size 7 /Root 1 0 R >>\nstartxref\n');
    expect(text.endsWith('%%EOF\n')).toBe(true);
  });

  it('paginates across multiple pages and redraws table headers on new pages', () => {
    const rows = Array.from({ length: 85 }, (_, index) => ({
      index: index + 1,
      description: `Linha tabular numero ${index + 1}`,
    }));

    const bytes = generateTabularPdf({
      title: 'Documento Paginado',
      subtitleLines: ['Teste de paginacao automatica'],
      columns: [
        { key: 'index', label: '#' },
        { key: 'description', label: 'Descricao' },
      ],
      rows,
    });

    const text = new TextDecoder('latin1').decode(bytes);
    expect(text).toContain('/Count 3');
    // Table header label "Descricao" should appear once per page (3 pages)
    const headerMatches = text.match(/\(Descricao\) Tj ET/gu);
    expect(headerMatches).toHaveLength(3);
    expect(text.endsWith('%%EOF\n')).toBe(true);
  });

  it('escapes parentheses, backslashes, control whitespace and WinAnsi characters safely', () => {
    const literalBytes = encodePdfWinAnsiLiteral('Alpha (Q4) \\ path\nline\tbreak € — çãõ 😀');
    const literal = new TextDecoder('latin1').decode(literalBytes);

    expect(literal.startsWith('(')).toBe(true);
    expect(literal.endsWith(')')).toBe(true);
    expect(literal).toContain('Alpha \\(Q4\\) \\\\ path line break ');
    // Non-WinAnsi emoji surrogate pair falls back safely to '?'
    expect(literal).toContain('??');
    // Euro (0x80) and em-dash (0x97) encoded as single WinAnsi bytes
    expect(literalBytes).toContain(0x80);
    expect(literalBytes).toContain(0x97);
    // Latin-1 accented bytes preserved
    expect(literalBytes).toContain(0xe7); // ç
    expect(literalBytes).toContain(0xe3); // ã
  });

  it('renders configurable empty message when rows are empty', () => {
    const bytes = generateTabularPdf({
      title: 'Tabela Vazia',
      columns: [{ key: 'col', label: 'Coluna' }],
      rows: [],
      emptyTableMessage: 'Nenhum evento localizado.',
    });

    const text = new TextDecoder('latin1').decode(bytes);
    expect(text).toContain('(Nenhum evento localizado.) Tj ET');
    expect(text.endsWith('%%EOF\n')).toBe(true);
  });
});
