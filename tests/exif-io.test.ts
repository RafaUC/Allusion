/// <reference types="jest" />
import * as fs from 'fs';
import * as fse from 'fs-extra';
import exiftool from 'node-exiftool';
import ExifIO from '../common/ExifIO';

jest.mock('node-exiftool', () => {
  let capturedContents: Record<string, string[]> = {};

  const writeMetadata = jest.fn(async (_file: string, data: Record<string, any>) => {
    capturedContents = {};
    for (const [key, value] of Object.entries(data)) {
      // ExifTool reads these values from temporary files; capture them before cleanup
      if (key.endsWith('<')) {
        const paths = Array.isArray(value) ? value : [value];
        capturedContents[key.replace(/<$/, '')] = paths.map((p: string) =>
          fs.readFileSync(p, 'utf8'),
        );
      }
    }
    return { data: null, error: '1 image files updated' };
  });

  return {
    __esModule: true,
    default: {
      ExiftoolProcess: jest.fn().mockImplementation(() => ({
        writeMetadata,
        readMetadata: jest.fn(),
        _open: false,
      })),
      writeMetadataMock: writeMetadata,
      getCapturedContents: () => capturedContents,
    },
  };
});

const writeMetadata = (exiftool as any).writeMetadataMock as jest.Mock;
const getCapturedContents = (exiftool as any).getCapturedContents as () => Record<string, string[]>;

describe('ExifIO safe metadata writes', () => {
  beforeEach(() => {
    writeMetadata.mockClear();
  });

  it('writes markdown tags and extra properties through temporary files when needed', async () => {
    const exifIO = new ExifIO();
    const markdownValue = '{"Notes":"## Título 🚀\n**bold**"}';
    const tagWithNewline = 'Tag\nwith line break';

    await exifIO.writeTags('/tmp/photo.jpg', [[tagWithNewline]], markdownValue);

    expect(writeMetadata).toHaveBeenCalledTimes(1);
    const [filepath, data, args] = writeMetadata.mock.calls[0];
    expect(filepath).toBe('/tmp/photo.jpg');
    expect(args).toContain('charset exif=utf8');

    expect(data['XMP-xmp:ExtraProperties<']).toBeDefined();
    expect(data['HierarchicalSubject<']).toHaveLength(1);
    expect(data['Subject<']).toHaveLength(1);
    expect(data['Keywords<']).toHaveLength(1);

    const contents = getCapturedContents();
    expect(contents['XMP-xmp:ExtraProperties']).toEqual([markdownValue]);
    expect(contents['HierarchicalSubject']).toEqual([tagWithNewline]);

    const tempPaths = [data['XMP-xmp:ExtraProperties<'], ...data['HierarchicalSubject<']];
    await Promise.all(tempPaths.map((p: string) => expect(fse.pathExists(p)).resolves.toBe(false)));
  });

  it('removes temporary files when exiftool fails', async () => {
    writeMetadata.mockRejectedValueOnce(new Error('exiftool failed'));
    const exifIO = new ExifIO();

    await expect(
      exifIO.writeData('/tmp/photo.jpg', { ImageDescription: 'line 1\nline 2' }),
    ).rejects.toThrow('exiftool failed');

    const tempPath = writeMetadata.mock.calls[0][1]['ImageDescription<'];
    await expect(fse.pathExists(tempPath)).resolves.toBe(false);
  });

  it('exports extra properties even when a file has no tags', async () => {
    const exifIO = new ExifIO();

    await exifIO.writeTags('/tmp/photo.jpg', [], '{"Rating":5}');

    expect(writeMetadata).toHaveBeenCalledTimes(1);
    expect(writeMetadata.mock.calls[0][1]['XMP-xmp:ExtraProperties']).toBe('{"Rating":5}');
  });

  it('skips files with neither tags nor extra properties', async () => {
    const exifIO = new ExifIO();

    await exifIO.writeTags('/tmp/photo.jpg', [], '');

    expect(writeMetadata).not.toHaveBeenCalled();
  });

  it('keeps the safe-write behaviour for arbitrary metadata written by writeData', async () => {
    const exifIO = new ExifIO();

    await exifIO.writeData('/tmp/photo.jpg', { ImageDescription: 'line 1\nline 2' });

    expect(writeMetadata).toHaveBeenCalledTimes(1);
    expect(getCapturedContents()['ImageDescription']).toEqual(['line 1\nline 2']);
  });
});
