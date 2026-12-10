import { contentTypeFromKey, detectDocumentContent } from './document-content';

describe('document content detection', () => {
  it('accepts a real PDF signature', () => {
    expect(detectDocumentContent(Buffer.from('%PDF-1.7\n'))).toEqual({
      extension: '.pdf',
      contentType: 'application/pdf',
    });
  });

  it('accepts a real JPEG signature', () => {
    expect(detectDocumentContent(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00]))).toEqual({
      extension: '.jpg',
      contentType: 'image/jpeg',
    });
  });

  it('accepts a real PNG signature', () => {
    expect(
      detectDocumentContent(
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]),
      ),
    ).toEqual({ extension: '.png', contentType: 'image/png' });
  });

  it.each([
    ['empty', Buffer.alloc(0)],
    ['too short', Buffer.from([0xff, 0xd8])],
    ['plain text', Buffer.from('hello world')],
    ['GIF', Buffer.from('GIF89a')],
    ['truncated PDF marker', Buffer.from('%PDF')],
  ])('rejects %s bytes', (_label, buffer) => {
    expect(detectDocumentContent(buffer)).toBeNull();
  });

  it('rejects missing content', () => {
    expect(detectDocumentContent(undefined)).toBeNull();
  });

  it('maps stored key extensions to content types', () => {
    expect(contentTypeFromKey('captains/u/identity/a.pdf')).toBe('application/pdf');
    expect(contentTypeFromKey('captains/u/identity/a.PNG')).toBe('image/png');
    expect(contentTypeFromKey('captains/u/identity/a.jpg')).toBe('image/jpeg');
    expect(contentTypeFromKey('captains/u/identity/a.jpeg')).toBe('image/jpeg');
    expect(contentTypeFromKey('captains/u/identity/legacy')).toBe('image/jpeg');
  });
});
