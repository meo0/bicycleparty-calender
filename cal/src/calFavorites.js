import siteConfig from './siteConfig.js'
import { sitePath } from './urls.js'

export function buildPage() {
  function disabled() {
    return {
      enabled: false
    }
  }
  return {
    page: {
      title: `Favorites - ${siteConfig.title}`,
      banner: siteConfig.defaultListBanner,
    },
    shortcuts: {
      prev: disabled,
      next: disabled,
      addevent: sitePath("addevent/"),
      donate: sitePath("pages/donate"),
    } 
  }; 
}
