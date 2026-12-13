// Every skin target Tinkr has, registered once with the window's registry.

import { skinRegistry } from '../registry'
import { chatLogTarget } from './chatlog'
import { chipTarget } from './chip'
import { composerTarget } from './composer'
import { dockTabTarget } from './dockTab'
import { iconButtonTarget } from './iconButton'
import { messageTarget } from './message'
import { permissionTarget } from './permission'
import { questionTarget } from './question'
import { railTarget } from './rail'
import { sectionTarget } from './section'
import { segmentedTarget } from './segmented'
import { stopTarget } from './stop'
import { switchTarget } from './switch'
import { tabsTarget } from './tabs'
import { titleBarTarget } from './titlebar'

skinRegistry.addTarget(segmentedTarget)
skinRegistry.addTarget(tabsTarget)
skinRegistry.addTarget(switchTarget)
skinRegistry.addTarget(chipTarget)
skinRegistry.addTarget(sectionTarget)
skinRegistry.addTarget(iconButtonTarget)
skinRegistry.addTarget(dockTabTarget)
skinRegistry.addTarget(titleBarTarget)
skinRegistry.addTarget(railTarget)
skinRegistry.addTarget(stopTarget)
skinRegistry.addTarget(composerTarget)
skinRegistry.addTarget(chatLogTarget)
skinRegistry.addTarget(messageTarget)
skinRegistry.addTarget(permissionTarget)
skinRegistry.addTarget(questionTarget)

export { chatLogTarget, chipTarget, composerTarget, dockTabTarget, iconButtonTarget, messageTarget, permissionTarget, questionTarget, railTarget, sectionTarget, segmentedTarget, stopTarget, switchTarget, tabsTarget, titleBarTarget }
