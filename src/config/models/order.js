// src/models/order.js

module.exports = (sequelize, DataTypes) => {
  const Order = sequelize.define(
    "Order",
    {
      id: {
        type: DataTypes.INTEGER,
        autoIncrement: true,
        primaryKey: true,
      },

      event_id: {
        type: DataTypes.INTEGER,
        allowNull: false,
      },

      customer_id: {
        type: DataTypes.INTEGER,
        allowNull: false,
      },

      ticket_type: {
        type: DataTypes.ENUM("VIP", "GENERAL"),
        allowNull: false,
      },

      quantity: {
        type: DataTypes.INTEGER,
        allowNull: false,
      },

      price_per_ticket: {
        type: DataTypes.DECIMAL(10, 2),
        allowNull: false,
      },

      total_price: {
        type: DataTypes.DECIMAL(10, 2),
        allowNull: false,
      },

      status: {
        type: DataTypes.ENUM("PENDING", "PAID", "FAILED"),
        allowNull: false,
        defaultValue: "PENDING",
      },
    },
    {
      tableName: "orders",
      timestamps: true,
      createdAt: "created_at",
      updatedAt: "updated_at",
    }
  );

  Order.associate = (models) => {
    Order.belongsTo(models.Event, {
      foreignKey: "event_id",
      as: "event",
    });

    Order.belongsTo(models.User, {
      foreignKey: "customer_id",
      as: "customer",
    });

    Order.hasMany(models.Payment, {
      foreignKey: "order_id",
      as: "payments",
    });
  };

  return Order;
};