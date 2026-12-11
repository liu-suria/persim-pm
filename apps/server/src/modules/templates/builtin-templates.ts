/** Built-in prototype templates seeded into every workbench. */
import { COMMERCE_BUILTIN_TEMPLATES, type BuiltinTemplateDefinition } from './builtin-templates-data.js';
import { ENTERPRISE_BUILTIN_TEMPLATES } from './builtin-templates-enterprise-data.js';

export const BUILTIN_TEMPLATES: BuiltinTemplateDefinition[] = [
  ...COMMERCE_BUILTIN_TEMPLATES,
  ...ENTERPRISE_BUILTIN_TEMPLATES
];
