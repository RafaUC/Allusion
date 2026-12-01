// This file is our connector for reading/writing EXIF metadata, using ExifTool under the hood.
// Initially I wanted to make use of the exiftool-vendored dependency, since it's seems
// quite nicely set-up and is still being maintained. Getting it to work in Electron
// was a real pain and I gave up. I read about others not being able to get it to work on MacOS
// and I can't test that personally, so I went with an alternative: node-exiftool.
// -
// The other one (exiftool-vendored) claims to have much better performance though,
// should give it another go sometime, perhaps even forking it and add better electron/webpack
// compatibility.

// Note about the terminology:
// - In Allusion, we call "tags" the labels you can assign to images
// - In ExifTool, any attribute in the metadata of an image is called a "tag"
//   The type of tags we use in Allusion are stored in the "Subject", "Keyword"
//   and "HierarchicalSubject" attributes - this last one being special, e.g. "Body | Arm | Hand"

/**
 * Braindump:
 * When we need to write:
 * - When tags are added/removed to a file (duh)
 * - When a tag is renamed: write it to all files tagged with it
 * - When a tag is moved to a different parent in the hierarchy: also write to all files
 * note: these should all be batchable
 *
 * When to read:
 * - When adding new location, like we currently do with image resolution (could replace that with exiftool)
 * - On start-up, look for changed tags (like we do with checking whether files still exist)
 * - On file-change (file watcher)
 * note: exiftool can read all files in a directory recursively
 *
 * Other things:
 * - Would be cool to show all exif info in inspector
 */

// v2: node exitfool
// TODO: Can read whole folder (batching): https://www.npmjs.com/package/node-exiftool#reading-directory
// Even subfolders with -r, e.g. remove all metadata in all subfolders using `exiftool -r -all= -overwrite_original MyFolder .`
// https://exiftool.org/#performance
// Capabilities
// - batch processing capabilities: the ability to process multiple files or entire directories with a single command
// - execute option may be used to perform multiple independent operations with a single invocation of exiftool
// finds:
// - automatically update Subject/Keywords when updating HierarchicalSubject: https://exiftool.org/forum/index.php?topic=9208.0
// Update: only doing an export/import for all images for now, not real-time updates
import * as fse from 'fs-extra';
import { action, makeObservable, observable, runInAction } from 'mobx';
import exiftool from 'node-exiftool';
import { IS_WIN } from './process';
import { getExtraResourcePath } from './fs';
// Namespace imports keep these Node builtins working under both webpack and CommonJS (Jest)
import * as os from 'os';
import * as path from 'path';
import * as crypto from 'crypto';

// The exif binary is placed using ElectronBuilder's extraResources:
const exiftoolRunnable = IS_WIN ? 'exiftool.exe' : 'exiftool.pl';

const EXIF_TOOL_PATH = getExtraResourcePath(`exiftool/${exiftoolRunnable}`);

console.log('Exif tool path: ', EXIF_TOOL_PATH);
const ep = new exiftool.ExiftoolProcess(EXIF_TOOL_PATH);

const defaultWriteArgs = [
  // overwrite_original to prevent duplicate files appearing.
  // in_place to prevent changing the file's inode number,
  // which would desync with the database
  // and break detection of renamed files
  'overwrite_original_in_place',
  'codedcharacterset=utf8', // needed for adobe products: https://www.npmjs.com/package/node-exiftool#writing-tags-for-adobe-in-utf8
  'P', // for preserving the modified date of files
];

class ExifIO {
  @observable hierarchicalSeparator: string;

  private isOpening = false;

  // For accented characters and foreign alphabets, an extra arg is needed on Windows
  // https://www.npmjs.com/package/node-exiftool#reading-utf8-encoded-filename-on-windows
  extraArgs = IS_WIN ? ['charset filename=utf8'] : [];

  constructor(hierarchicalSeparator: string = '|') {
    this.hierarchicalSeparator = hierarchicalSeparator;

    makeObservable(this);
  }

  isOpen(): boolean {
    return ep._open || false;
  }

  async initialize(): Promise<ExifIO> {
    if (ep._open) {
      return this;
    }
    if (!this.isOpening) {
      this.isOpening = true;
      const pid = await ep.open();
      console.log('Started exiftool process %s', pid);
    } else {
      await new Promise<void>((resolve) =>
        setInterval(() => {
          if (ep._open) {
            resolve();
          }
        }, 50),
      );
    }
    return this;
  }

  async close(): Promise<void> {
    if (ep._open) {
      console.log('Closing Exiftool...');
      await ep.close();
      console.log('Closed Exiftool');
    }
  }

  @action.bound setHierarchicalSeparator(val: string): void {
    this.hierarchicalSeparator = val;
    localStorage.setItem('hierarchical-separator', val);
  }

  // ------------------

  /** Merges the HierarchicalSubject, Subject and Keywords into one list of tags, removing any duplicates */
  static convertMetadataToHierarchy(entry: exiftool.IMetadata, separator: string): string[][] {
    const parseExifFieldAsString = (val: any) =>
      Array.isArray(val) ? val : val?.toString() ? [val.toString()] : [];

    const tagHierarchy = parseExifFieldAsString(entry.HierarchicalSubject);
    const subject = parseExifFieldAsString(entry.Subject);
    const keywords = parseExifFieldAsString(entry.Keywords);

    // these toString() methods are here because they are automatically parsed to numbers if they could be numbers :/
    const splitHierarchy = tagHierarchy.map((h) => h.toString().split(separator));
    const allPlainTags = Array.from(
      new Set([...subject.map((s) => s.toString()), ...keywords.map((s) => s.toString())]),
    );

    // Filter out duplicates of tagHierarchy and the other plain tags:
    const filteredTags = allPlainTags.filter((tag) =>
      splitHierarchy.every((h) => h[h.length - 1] !== tag),
    );

    if (tagHierarchy.length + filteredTags.length > 0) {
      console.debug('Parsed tags', { tagHierarchy, subject, keywords });
    }
    return [...splitHierarchy, ...filteredTags.map((t) => [t])];
  }
  async readTags(filepath: string): Promise<string[][]> {
    const metadata = await ep.readMetadata(filepath, [
      'HierarchicalSubject',
      'Subject',
      'Keywords',
      ...this.extraArgs,
    ]);
    if (metadata.error || !metadata.data?.[0]) {
      throw new Error(metadata.error || 'No metadata entry');
    }
    const entry = metadata.data[0];
    return ExifIO.convertMetadataToHierarchy(
      entry,
      runInAction(() => this.hierarchicalSeparator),
    );
  }

  async readExtraProperties(filepath: string): Promise<string | undefined> {
    const metadata = await ep.readMetadata(filepath, [
      'XMP-xmp:ExtraProperties',
      ...this.extraArgs,
    ]);
    if (metadata.error || !metadata.data?.[0]) {
      throw new Error(metadata.error || 'No metadata entry');
    }
    const extraPropertiesRaw = metadata.data[0].ExtraProperties ?? undefined;
    return extraPropertiesRaw;
  }

  async readExifTags(filepath: string, tags: string[]): Promise<(string | undefined)[]> {
    const metadata = await ep.readMetadata(filepath, [...tags, ...this.extraArgs]);
    if (metadata.error || !metadata.data?.[0]) {
      throw new Error(metadata.error || 'No metadata entry');
    }
    const entry = metadata.data[0];
    return tags.map((t) => entry[t]?.toString() || undefined);
  }

  /** Reads file metadata for all files in a folder (and recursively for its subfolders) */
  // async readTagsRecursively(directory: string) {
  //   const metadata = await ep.readMetadata(directory, [
  //     'HierarchicalSubject',
  //     'Subject',
  //     'Keywords',
  //     'r',
  //   ]);
  //   if (metadata.error || !metadata.data?.[0]) {
  //     throw new Error(metadata.error || 'No metadata entries found');
  //   }
  //   const entry = metadata.data[0];
  //   return ExifIO.convertMetadataToHierarchy(
  //     entry,
  //     runInAction(() => this.hierarchicalSeparator),
  //   );
  // }

  /**
   * Writes metadata values that may contain Markdown text.
   *
   * Values with line breaks or control characters cannot be passed as regular arguments:
   * node-exiftool writes one argument per line to exiftool's stdin, so such a value would be
   * split into several arguments. They are written to a temporary UTF-8 file and passed with
   * ExifTool's `-TAG<=file` syntax instead. Array values keep their order: if one item needs
   * a file, all items of that tag are written to files.
   */
  private async writeMetadataWithSafeValues(
    filepath: string,
    data: exiftool.IMetadata,
    args: string[],
  ): Promise<void> {
    const tempFiles: string[] = [];

    const needsFile = (value: unknown): value is string =>
      typeof value === 'string' && /[\r\n\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(value);

    const writeToTempFile = async (value: string): Promise<string> => {
      const tempPath = path.join(
        os.tmpdir(),
        `allusion-exif-${crypto.randomBytes(8).toString('hex')}.txt`,
      );
      // without BOM and without final newline: the original text is saved exactly
      await fse.writeFile(tempPath, value, { encoding: 'utf8' });
      tempFiles.push(tempPath);
      // forward slashes work on Windows too and avoid escaping backslashes in the argument
      return tempPath.replace(/\\/g, '/');
    };

    try {
      const safeData: exiftool.IMetadata = {};

      for (const [key, value] of Object.entries(data)) {
        if (Array.isArray(value)) {
          const useFiles = value.some(needsFile);
          safeData[useFiles ? `${key}<` : key] = useFiles
            ? await Promise.all(value.map((item: unknown) => writeToTempFile(String(item))))
            : value;
        } else if (needsFile(value)) {
          // node-exiftool will use `-${key}=${value}`, so the key 'Tag<' produces `-Tag<=path`
          safeData[`${key}<`] = await writeToTempFile(value);
        } else {
          safeData[key] = value;
        }
      }

      const res = await ep.writeMetadata(filepath, safeData, args);

      if (!res.error?.endsWith('1 image files updated')) {
        console.error('Could not update file metadata', res);
        throw new Error(res.error || 'Unknown error');
      }
    } finally {
      // cleanup temporal files
      await Promise.all(tempFiles.map((file) => fse.remove(file).catch(() => undefined)));
    }
  }

  /** Overwrites the tags of a specific file */
  @action.bound async writeTags(
    filepath: string,
    tagNameHierarchy: string[][],
    extraPropertiesJson: string,
  ): Promise<void> {
    // TODO: Could also write the meta-metadata, e.g.:
    // History Action                  : saved
    // History Instance ID             : xmp.iid:14020DA03863EB11B2D999D21045C35B
    // History When                    : 2021:01:30 21:20:41+01:00
    // History Software Agent          : Adobe Bridge CS6 (Windows)

    // Writing to multiple files: `exiftool -artist=me a.jpg b.jpg c.jpg`
    // Can add and remove simultaneously with `exiftool -keywords+="add this" -keywords-="remove this"`
    // Multiple at once with `-sep ", " -keywords="one, two, three"`

    // Extra properties may be exported for files without tags, so don't bail out just because
    // the tag hierarchy is empty.
    if (!tagNameHierarchy.length && !extraPropertiesJson) {
      return;
    }

    const subject = tagNameHierarchy.map((entry) => entry[entry.length - 1]);

    console.debug('Writing', tagNameHierarchy.join(', '), 'to', filepath);
    console.debug('Writing extra properties', extraPropertiesJson, 'to', filepath);

    // 'charset exif=utf8' allows saving emojis/accents in metadata text (e.g. Markdown values)
    const args = [...defaultWriteArgs, 'charset exif=utf8', ...this.extraArgs];

    await this.writeMetadataWithSafeValues(
      filepath,
      {
        HierarchicalSubject: tagNameHierarchy.map((hierarchy) =>
          hierarchy.join(this.hierarchicalSeparator),
        ),
        Subject: subject,
        Keywords: subject,
        // History: {},
        'XMP-xmp:ExtraProperties': extraPropertiesJson,
      },
      args,
    );
  }

  /** Can be used to write arbitrary metadata. For "Subject" data (the "tags" in Allusion), use writeTags! */
  @action.bound async writeData(
    filepath: string,
    data: exiftool.IMetadata,
    opts?: {
      /** Only writes fields if they have not been set yet */
      onlyIfUndefined?: boolean;
    },
  ): Promise<void> {
    console.debug('Writing', data, 'to', filepath);

    // 'charset exif=utf8' allows saving emojis/accents in EXIF tags (ImageDescription, etc.)
    // Without this, ExifTool encodes them as Latin and discards what doesn't fit.
    const args = [...defaultWriteArgs, 'charset exif=utf8', ...this.extraArgs];

    let finalData = data;

    if (opts?.onlyIfUndefined) {
      const keys = Object.keys(data);
      const existingData = await this.readExifTags(filepath, keys);

      const fieldsToWrite = existingData
        .filter((value) => !value || (Array.isArray(value) && value.length === 0))
        .map((_, index) => keys[index]);

      if (fieldsToWrite.length === 0) {
        return;
      }

      finalData = {};
      fieldsToWrite.forEach((key) => {
        finalData[key] = data[key];
      });
    }

    // Markdown values may contain line breaks or control characters: handle them like writeTags
    await this.writeMetadataWithSafeValues(filepath, finalData, args);
  }

  /** Reads metadata from a file and organizes it into a nested object structure */
  async readData(filepath: string): Promise<{ [key: string]: { [key: string]: any } }> {
    let metadata: Awaited<ReturnType<typeof ep.readMetadata>> | undefined = undefined;
    try {
      metadata = await ep.readMetadata(filepath, ['G0', ...this.extraArgs]);
      if (metadata.error || !metadata.data?.[0]) {
        throw new Error(metadata.error || 'No metadata entry');
      }
      const entry = metadata.data[0];
      const nestedData: { [key: string]: { [key: string]: any } } = {};
      Object.entries(entry).forEach(([key, value]) => {
        // Separamos el prefijo (categoría) del nombre de la propiedad
        // Ejemplo: "File:FileName" -> category: "File", prop: "FileName"
        const [category, ...propParts] = key.split(':');
        const propName = propParts.join(':');

        if (propName) {
          // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
          if (!nestedData[category]) {
            nestedData[category] = {};
          }
          nestedData[category][propName] = value;
        } else {
          // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
          if (!nestedData['General']) {
            nestedData['General'] = {};
          }
          nestedData['General'][category] = value;
        }
      });
      return nestedData;
    } catch (e) {
      console.error('Could not read metadata from ', filepath, e, metadata);
      return { error: { error: 'Could not read metadata' } };
    }
  }

  /** Adds */
  // async addTag(files: string[], tagHierarchy: string[]) {
  //   // concat file paths into one big string, each surrounded by double quotes
  //   const command = files.map((filePath) => `"${filePath}"`).join(' ');
  //   const res = await ep.writeMetadata(
  //     command,
  //     // the "MyHS" is a custom exiftool tag, see the .Exilfool_config file for more details
  //     { 'MyHS+': tagHierarchy },
  //     ['overwrite_original '], // added this because it was leaving behind duplicate files (with _original appended to filename)
  //   );
  //   if (!res.error?.endsWith(`${files.length} image files updated`)) {
  //     console.error('Could not update file metadata', res);
  //   }
  // }
  // async removeTag(files: string[], tagHierarchy: string[]) {
  //   const command = files.map((filePath) => `"${filePath}"`).join(' ');
  //   const res = await ep.writeMetadata(command, { 'MyHS-': tagHierarchy }, ['overwrite_original ']);
  //   if (!res.error?.endsWith(`${files.length} image files updated`)) {
  //     console.error('Could not update file metadata', res);
  //   }
  // }
  // async replaceTag(files: string[], oldTagHierarchy: string[], newTagHierarchy: string[]) {
  //   const command = files.map((filePath) => `"${filePath}"`).join(' ');
  //   const res = await ep.writeMetadata(
  //     command,
  //     {
  //       'MyHS-': oldTagHierarchy,
  //       'MyHS+': newTagHierarchy,
  //     },
  //     ['overwrite_original '], // added this because it was leaving behind duplicate files (with _original appended to filename)
  //   );
  //   if (!res.error?.endsWith(`${files.length} image files updated`)) {
  //     console.error('Could not update file metadata', res);
  //   }
  // }

  /**
   * Extracts the width and height resolution of an image file from its exif data.
   * @param filepath The file to read the resolution from
   * @returns The width and height of the image, or width and height as 0 if the resolution could not be determined.
   */
  async getDimensions(filepath: string): Promise<{ width: number; height: number }> {
    let metadata: Awaited<ReturnType<typeof ep.readMetadata>> | undefined = undefined;
    try {
      metadata = await ep.readMetadata(filepath, [
        's3',
        'ImageWidth',
        'ImageHeight',
        ...this.extraArgs,
      ]);
      if (metadata.error || !metadata.data?.[0]) {
        throw new Error(metadata.error || 'No metadata entry');
      }
      const entry = metadata.data[0];
      const { ImageWidth, ImageHeight } = entry;
      return { width: ImageWidth, height: ImageHeight };
    } catch (e) {
      console.error('Could not read image dimensions from ', filepath, e, metadata);
      return { width: 0, height: 0 };
    }
  }

  /**
   * Extracts the embedded thumbnail of a file into its own separate image file
   * @param input
   * @param output
   * @returns Whether the thumbnail could be extracted successfully
   */
  async extractThumbnail(input: string, output: string): Promise<boolean> {
    // TODO: should be possible to pipe it immediately. Node-exiftool doesn't seem to allow that
    // const manualCommand = `"${input}" -PhotoshopThumbnail -b > "${output}"`;
    // console.log(manualCommand);
    // const res = await ep.readMetadata(manualCommand);
    // console.log(res);

    // TODO: can also extract preview from RAW https://exiftool.org/forum/index.php?topic=7408.0

    if (!this.isOpen()) {
      return false;
    }

    const res = await ep.readMetadata(input, ['ThumbnailImage', 'PhotoshopThumbnail', 'b']);

    let data = res.data?.[0]?.ThumbnailImage || res.data?.[0]?.PhotoshopThumbnail;
    if (data) {
      if (data.startsWith?.('base64')) {
        data = data.replace('base64:', '');
        await fse.writeFile(output, Buffer.from(data, 'base64'));
      } else {
        await fse.writeFile(output, data);
      }
      return true;
    }
    return false;
  }
}

export default ExifIO;
