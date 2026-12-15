// The server decides a chat file's type from its first bytes (Sprint 5 Review, requirement 13).
const { detectFileType } = require('../src/utils/fileType');
const { cleanFileName } = require('../src/services/supportAttachment.service');
const { SAMPLES } = require('./helpers/sampleFiles');

describe('detectFileType knows the allowed chat files', () => {
  test.each([
    ['pdf', 'application/pdf', '.pdf'],
    ['jpeg', 'image/jpeg', '.jpg'],
    ['png', 'image/png', '.png'],
    ['gif', 'image/gif', '.gif'],
    ['webp', 'image/webp', '.webp'],
    ['mp4', 'video/mp4', '.mp4'],
    ['mov', 'video/quicktime', '.mov'],
    ['webm', 'video/webm', '.webm'],
  ])('a %s file is %s', (sample, mimeType, extension) => {
    expect(detectFileType(SAMPLES[sample])).toEqual({ mimeType, extension });
  });
});

describe('detectFileType refuses everything else', () => {
  test.each([
    ['a Windows program (MZ)', SAMPLES.exe],
    ['plain text', Buffer.from('hello, this is not a picture')],
    ['an HTML page', Buffer.from('<!DOCTYPE html><script>alert(1)</script>')],
    ['a ZIP archive', Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00])],
    [
      'a HEIC photo (ftyp heic)',
      Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypheic\0\0\0\0')]),
    ],
    [
      'M4A audio (ftyp M4A)',
      Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypM4A \0\0\0\0')]),
    ],
    [
      'a Matroska video that is not WebM',
      Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.from('matroska')]),
    ],
    [
      'a RIFF file that is not WebP (WAV)',
      Buffer.concat([Buffer.from('RIFF'), Buffer.from([0, 0, 0, 0]), Buffer.from('WAVEfmt ')]),
    ],
    ['an empty file', Buffer.alloc(0)],
    ['a file shorter than its signature', Buffer.from([0x89, 0x50])],
  ])('%s gives null', (label, buffer) => {
    expect(detectFileType(buffer)).toBeNull();
  });

  test('something that is not a Buffer gives null', () => {
    expect(detectFileType('%PDF-1.7')).toBeNull();
    expect(detectFileType(undefined)).toBeNull();
  });
});

describe('cleanFileName keeps a safe name to show', () => {
  test.each([
    ['photo.png', '.png', 'photo.png'],
    ['../../etc/passwd', '.pdf', 'passwd'],
    ['C:\\Users\\ash\\card.png', '.png', 'card.png'],
    ['bad"name<>.png', '.png', 'badname.png'],
    ['line\r\nbreak.pdf', '.pdf', 'linebreak.pdf'],
    // Characters the database rule refuses as control characters ([:cntrl:]).
    ['c1\u0085\u009bcontrol.pdf', '.pdf', 'c1control.pdf'],
    ['line\u2028para\u2029sep.png', '.png', 'lineparasep.png'],
    ['\u0080\u009f', '.gif', 'attachment.gif'],
    ['sipariş fişi.pdf', '.pdf', 'sipariş fişi.pdf'],
    ['Ünlü Çağrı ĞÜŞİÖÇ.png', '.png', 'Ünlü Çağrı ĞÜŞİÖÇ.png'],
    ['', '.jpg', 'attachment.jpg'],
    [undefined, '.mp4', 'attachment.mp4'],
  ])('%j -> %j', (name, extension, expected) => {
    expect(cleanFileName(name, extension)).toBe(expected);
  });

  test('very long names are cut to 200 characters', () => {
    expect(cleanFileName(`${'a'.repeat(300)}.png`, '.png')).toHaveLength(200);
  });
});
