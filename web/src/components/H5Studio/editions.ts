import press from "./templates/press.html?raw"
import field from "./templates/field.html?raw"
import gallery from "./templates/gallery.html?raw"
import brief from "./templates/brief.html?raw"
import guide from "./templates/guide.html?raw"
import letter from "./templates/letter.html?raw"

import { h5Editions } from "../../../shared/h5Editions"

const shells = { press, field, gallery, brief, guide, letter }
export const editions = h5Editions.map(t => ({ ...t, wechat: `h5-${t.id}`, html: shells[t.id] }))
export type Edition = typeof editions[number]
