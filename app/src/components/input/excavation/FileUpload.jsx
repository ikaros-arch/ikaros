import React, { useState, useCallback } from 'react';
import { useDropzone } from 'react-dropzone';
import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import CircularProgress from '@mui/material/CircularProgress';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import { v4 as uuidv4 } from 'uuid';
import axios from 'axios';
import { Capacitor } from '@capacitor/core';
import { Filesystem } from '@capacitor/filesystem';
import { useStore } from '@/stores/store';
import { isNativeApp } from 'helpers/platform';
import { isOffline } from '@/offline/connectivity';
import { isConnectivityError } from '@/offline/networkError';
import { stashUpload } from '@/offline/uploadQueue';

/**
 * Excavation-only photo upload widget.
 *
 * Accepts JPG / PNG / HEIC / HEIF / TIFF / WEBP. The storage-api converts
 * non-JPEG inputs to JPEG and writes the result to
 * `/data/iiif/<subtype>/<uuid>.jpg` so IIPImage can serve it directly.
 *
 * On a successful upload the component:
 *   - assigns a UUID to currData (matching the photo row + the saved file);
 *   - sets `filename` to the converted name (e.g. `<uuid>.jpg`);
 *   - if the EXIF DateTimeOriginal was present and `recorded_at` is empty,
 *     pre-fills `recorded_at` from EXIF.
 *
 * Required prop:
 *   subtype  — one of 'field', 'find', 'bag', 'vessel'. Determines the IIIF
 *              subdirectory and triggers JPEG conversion server-side.
 */
const PHOTO_SUBTYPES = ['field', 'find', 'bag', 'vessel'];

const ACCEPTED_FORMATS = {
  'image/jpeg':       ['.jpg', '.jpeg'],
  'image/png':        ['.png'],
  'image/tiff':       ['.tif', '.tiff'],
  'image/webp':       ['.webp'],
  'image/heic':       ['.heic'],
  'image/heif':       ['.heif'],
  // Some browsers report HEIC files with an empty MIME type — accept by extension too.
  '':                 ['.heic', '.heif'],
};

const FileUpload = ({ currData, setCurrData, subtype, extraMetadata }) => {
  const [loading, setLoading] = useState(false);
  // Track the most recently uploaded file in this session so we can show
  // an unambiguous confirmation. Falls back to currData.filename when the
  // modal is opened on an existing photo.
  const [lastUpload, setLastUpload] = useState(null);
  const mediaTypes = useStore(state => state.mediaTypes);
  const domain = useStore(state => state.env.domainName);
  const setSnackbarOpen = useStore(state => state.setSnackbarOpen);
  const setSnackbarData = useStore(state => state.setSnackbarData);

  const subtypeOk = PHOTO_SUBTYPES.includes(subtype);

  const onDrop = useCallback(
    (acceptedFiles) => {
      if (!subtypeOk) {
        setSnackbarData({
          actionType: 'upload',
          messageType: 'error',
          messageText: `Cannot upload: unknown photo subtype "${subtype}".`,
        });
        setSnackbarOpen(true);
        return;
      }

      setLoading(true);
      const file = acceptedFiles[0];
      const newUuid = currData?.uuid || uuidv4();

      const mediaTypeLabel = mediaTypes.find(
        (t) => t.uuid === currData?.media_type,
      )?.label;

      // The form fields that go with the file, kept as an object so an
      // offline photo can carry them to its later upload (WP8).
      const fields = {
        media_type: mediaTypeLabel || '',
        media_type_uuid: currData?.media_type || '',
        creator: currData?.photographer || currData?.creator || '',
        captured_at: currData?.recorded_at || currData?.captured_at || '',
        license: currData?.copyright || '',
        description: currData?.description || '',
      };
      // Optional contextual fields used by the storage-api to write
      // EXIF/IPTC headers into the JPEG. Skipped when empty so the server
      // sees a `None` rather than an empty string.
      if (extraMetadata) {
        Object.entries(extraMetadata).forEach(([key, value]) => {
          if (value !== null && value !== undefined && value !== '') fields[key] = String(value);
        });
      }
      const formData = new FormData();
      formData.append('file', file);
      formData.append('uuid', newUuid);
      formData.append('subtype', subtype);
      Object.entries(fields).forEach(([key, value]) => formData.append(key, value));

      /**
       * No connection (Phase I.2, WP8): keep the photo on the device. The
       * form gets the filename the server will give it, and saving queues
       * the file before the row (offline/uploadQueue.js).
       */
      const keepOnDevice = async () => {
        const kept = await stashUpload(
          { photoUuid: newUuid, subtype, file, fields },
          { fs: Filesystem, convertFileSrc: (uri) => Capacitor.convertFileSrc(uri) },
        );
        setCurrData((prev) => ({ ...prev, uuid: kept.uuid, filename: kept.filename }));
        setLastUpload({ originalName: file.name, storedName: kept.filename, sizeBytes: file.size, onDevice: true });
        setSnackbarData({
          actionType: 'upload',
          messageType: 'info',
          messageText: 'Photo kept on this device. It uploads once the photo is saved and you are back online.',
        });
      };
      const keepFailed = (error) => {
        console.error('Could not keep the photo on the device', error);
        setSnackbarData({ actionType: 'upload', messageType: 'error', messageText: `Could not keep the photo: ${error.message}` });
      };

      if (isNativeApp() && isOffline()) {
        keepOnDevice().catch(keepFailed).finally(() => { setLoading(false); setSnackbarOpen(true); });
        return;
      }

      axios
        .post(`https://${domain}/upload/`, formData, {
          headers: { 'Content-Type': 'multipart/form-data' },
        })
        .then((response) => {
          const data = response?.data || {};
          const newFilename = data.filename || data.file_filename;
          const exifRecordedAt = data.recorded_at_exif || null;

          setCurrData((prev) => ({
            ...prev,
            uuid: newUuid,
            filename: newFilename,
            // Only auto-fill recorded_at if the user hasn't set it.
            ...(exifRecordedAt && !prev?.recorded_at
              ? { recorded_at: exifRecordedAt }
              : {}),
            url: data.file_path,
          }));

          setLastUpload({
            originalName: file.name,
            storedName: newFilename,
            sizeBytes: file.size,
          });

          setSnackbarData({
            actionType: 'upload',
            messageType: 'success',
            messageText: `${data.message || 'Uploaded'}: ${data.file_originalname} → ${newFilename}`,
          });
        })
        .catch((error) => {
          // Lost the connection on the way: keep it on the device instead.
          if (isNativeApp() && isConnectivityError(error)) return keepOnDevice().catch(keepFailed);
          console.error('Error uploading file', error);
          const detail =
            error.response?.data?.detail || error.response?.data?.message || error.message;
          setSnackbarData({
            actionType: 'upload',
            messageType: 'error',
            messageText: `Upload failed: ${detail}`,
          });
        })
        .finally(() => {
          setLoading(false);
          setSnackbarOpen(true);
        });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [currData, subtype, subtypeOk, domain, mediaTypes, extraMetadata],
  );

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    maxFiles: 1,
    multiple: false,
    accept: ACCEPTED_FORMATS,
  });

  if (loading) {
    return <CircularProgress />;
  }

  if (!currData?.media_type) {
    return (
      <Typography variant="subtitle1" style={{ padding: '20px' }}>
        Please select a media type before uploading a file.
      </Typography>
    );
  }

  if (!subtypeOk) {
    return (
      <Typography variant="subtitle1" color="error" style={{ padding: '20px' }}>
        Photo upload is not configured for subtype "{String(subtype)}".
      </Typography>
    );
  }

  // Prefer the in-session upload record (which knows the original filename),
  // fall back to currData.filename when re-opening the modal on an existing
  // photo. `hasUpload` drives the confirmation panel below the dropzone.
  const uploadedName = lastUpload?.storedName || currData?.filename || null;
  const hasUpload = Boolean(uploadedName);

  const formatBytes = (n) => {
    if (!n && n !== 0) return '';
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  };

  return (
    <Box>
      <div
        {...getRootProps()}
        style={{
          border: '2px dashed #000',
          padding: '20px',
          cursor: 'pointer',
          background: isDragActive
            ? '#f0f0f0'
            : hasUpload
              ? '#f1f8e9'
              : 'transparent',
        }}
      >
        <input {...getInputProps()} />
        <p style={{ margin: 0 }}>
          {isDragActive
            ? 'Drop the photo here…'
            : hasUpload
              ? 'Drag a new photo or click to replace the uploaded file.'
              : 'Drag a photo, or click to select. JPG, PNG, HEIC, HEIF, TIFF or WEBP.'}
        </p>
      </div>

      {hasUpload && (
        <Box
          sx={{
            mt: 1,
            p: 1.5,
            border: '1px solid',
            borderColor: 'success.light',
            borderRadius: 1,
            bgcolor: 'success.lighter',
            display: 'flex',
            alignItems: 'flex-start',
            gap: 1,
          }}
        >
          <CheckCircleIcon color="success" fontSize="small" sx={{ mt: '2px' }} />
          <Box sx={{ minWidth: 0 }}>
            <Typography variant="subtitle2" sx={{ lineHeight: 1.2 }}>
              {lastUpload?.onDevice
                ? 'Kept on this device — uploads when saved and back online'
                : (lastUpload ? 'File uploaded' : 'File on record')}
            </Typography>
            {lastUpload?.originalName && lastUpload.originalName !== lastUpload.storedName && (
              <Typography variant="body2" sx={{ wordBreak: 'break-all' }}>
                <strong>Source:</strong> {lastUpload.originalName}
                {lastUpload.sizeBytes ? ` (${formatBytes(lastUpload.sizeBytes)})` : ''}
              </Typography>
            )}
            <Typography variant="body2" sx={{ wordBreak: 'break-all' }}>
              <strong>Stored as:</strong> {uploadedName}
            </Typography>
          </Box>
        </Box>
      )}
    </Box>
  );
};

export default FileUpload;
