package database

import "gorm.io/gorm"

// 主迁移保留上游编号。只搬移名称、校验值和版本均匹配的旧记录，
// 保留首次执行时间。目标编号冲突时整个升级事务回滚。
func reconcileSimpleMigrations(tx *gorm.DB) error {
	for _, move := range []struct {
		from, to int64
		main     bool
	}{{6, 10, false}, {7, 11, false}, {122, 12, true}, {127, 12, true}, {128, 13, true}} {
		target := yingceSchemaMigrations[move.to-1]
		table := yingceSchemaMigration{}.TableName()
		if move.main {
			table = schemaMigration{}.TableName()
		}
		var rows []schemaMigration
		if err := tx.Table(table).Where("version = ? AND name = ? AND checksum = ?", move.from, target.name, target.checksum).Find(&rows).Error; err != nil {
			return err
		}
		for _, row := range rows {
			row.Version = target.version
			dest := yingceSchemaMigration(row)
			if err := tx.Create(&dest).Error; err != nil {
				return err
			}
			if err := tx.Table(table).Where("version = ? AND name = ? AND checksum = ?", move.from, target.name, target.checksum).Delete(&schemaMigration{}).Error; err != nil {
				return err
			}
		}
	}
	return nil
}
