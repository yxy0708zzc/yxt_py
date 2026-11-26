import { describe, expect, it } from 'vitest'
import { appBaseUrl, appPath, stripAppBase } from './appPath'

describe('子路径部署的路径拼接与还原', () => {
  it('base 为根路径时保持原样（本地开发与既有行为不变）', () => {
    expect(appPath('/api/v1/chat/stream')).toBe('/api/v1/chat/stream')
    expect(stripAppBase('/cases?q=停车')).toBe('/cases?q=停车')
    expect(appPath('/api/x', '/')).toBe('/api/x')
    expect(stripAppBase('/cases', '/')).toBe('/cases')
  })
  it('子路径 base 下补全站点内绝对路径', () => {
    expect(appPath('/api/v1/chat/stream', '/yixintong/')).toBe('/yixintong/api/v1/chat/stream')
    expect(appPath('/maps/china.json', '/yixintong/')).toBe('/yixintong/maps/china.json')
    expect(appPath('api/v1/x', '/yixintong')).toBe('/yixintong/api/v1/x')
  })
  it('剥离 base 前缀，保留查询串与哈希', () => {
    expect(stripAppBase('/yixintong/cases', '/yixintong/')).toBe('/cases')
    expect(stripAppBase('/yixintong/cases?q=停车&page=2', '/yixintong/')).toBe(
      '/cases?q=停车&page=2',
    )
    expect(stripAppBase('/yixintong/#/x', '/yixintong/')).toBe('/#/x')
    expect(stripAppBase('/yixintong', '/yixintong/')).toBe('/')
  })
  it('不误伤名字相近或不带前缀的路径', () => {
    expect(stripAppBase('/yixintong-other/cases', '/yixintong/')).toBe('/yixintong-other/cases')
    expect(stripAppBase('/cases', '/yixintong/')).toBe('/cases')
  })
  it('配置项是完整 URL 或空串时保持原样，只给站点内相对路径加前缀', () => {
    expect(appBaseUrl('/api/community', '/yixintong/')).toBe('/yixintong/api/community')
    expect(appBaseUrl('http://localhost:8501/api', '/yixintong/')).toBe(
      'http://localhost:8501/api',
    )
    expect(appBaseUrl('', '/yixintong/')).toBe('')
    expect(appBaseUrl('//cdn.example.com/x', '/yixintong/')).toBe('//cdn.example.com/x')
    expect(appBaseUrl('/api/community', '/')).toBe('/api/community')
  })
})
