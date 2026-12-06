/**
 * What the New Bag and New Find forms need before they will save.
 *
 * A surface find has no context, so there is no ASU to pick. The database
 * accepts that (asu is nullable on prod.bag_parent and prod.artefact, and no
 * trigger requires it). The forms make it an **active choice**, a "Surface
 * find" switch, rather than letting a forgotten ASU slip through. Only with
 * the switch on is the ASU not required.
 */

/**
 * The form fields that must be filled.
 *
 * @param {'bag_category'|'artefact_category'} categoryField
 * @param {{surfaceFind?: boolean}} [options]
 * @returns {string[]}
 */
export function newRecordRequiredFields(categoryField, { surfaceFind = false } = {}) {
  return [categoryField, 'trench', ...(surfaceFind ? [] : ['asu']), 'identifier', 'date_collected'];
}

/**
 * Required fields still empty; an empty list means the form can save.
 *
 * @param {object} formData
 * @param {'bag_category'|'artefact_category'} categoryField
 * @param {{surfaceFind?: boolean}} [options]
 * @returns {string[]}
 */
export function missingNewRecordFields(formData, categoryField, options) {
  return newRecordRequiredFields(categoryField, options)
    .filter((field) => formData?.[field] === null || formData?.[field] === undefined || formData?.[field] === '');
}

/**
 * The project a new trench starts with (#118).
 *
 * The Data scope's project when it picks out exactly one, otherwise the only
 * project in the database, otherwise none, so the form asks. Never a project
 * named in the code: a fixed uuid only exists in the database it came from.
 *
 * @param {string|null|undefined} scopeProject  scopeDefaults().project
 * @param {Array<{uuid: string}>|null|undefined} projects  the store's projects
 * @returns {string|null}
 */
export function defaultTrenchProject(scopeProject, projects) {
  if (scopeProject) return scopeProject;
  return Array.isArray(projects) && projects.length === 1 ? projects[0].uuid : null;
}
