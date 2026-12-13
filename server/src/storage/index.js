// The databases an enterprise can choose besides the platform's own.
import * as sharePoint from './sharepoint.js';
import * as sql from './sql.js';

export const STORAGE_TYPES = {
  sharepoint: { label: 'SharePoint Online', clean: sharePoint.clean, location: sharePoint.location, create: sharePoint.sharePointStore },
  sql: { label: 'SQL Server / Azure SQL', clean: sql.clean, location: sql.location, create: sql.sqlStore },
};
